"""
ETL de Captações por Projeto → PostgreSQL Local (PARALELO + BLINDADO)
=====================================================================
Percorre todos os PRONACs da tabela doacoes_salic,
busca o total_doado correto via /projetos/{pronac}/incentivadores,
e salva na tabela captacoes_projeto.

PROTEÇÕES:
- Health check antes de iniciar e entre lotes
- NUNCA faz TRUNCATE (usa UPSERT — pode re-executar sem medo)
- Resume automático com arquivo de progresso
- Retry com backoff para 503/429
- Alerta se um lote inteiro retorna 0 captações

Uso: python etl_captacoes.py
     python etl_captacoes.py --resume  (retoma de onde parou)
     python etl_captacoes.py --fresh   (limpa tabela e recomeça)
"""

import requests
import time
import sys
import json
import os
import threading
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed
from sqlalchemy import create_engine, text
from functools import partial
from dotenv import load_dotenv

# Forçar flush em todos os prints
print = partial(print, flush=True)

load_dotenv()

DATABASE_URL = os.getenv('DATABASE_URL', 'postgresql+psycopg2://postgres:postgres@localhost:5433/salic')
engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_size=10, max_overflow=5)

SALIC_BASE = "https://api.salic.cultura.gov.br/api/v1"
MAX_RETRIES = 3
RETRY_DELAY = 2
PROGRESS_FILE = "etl_captacoes_progress.json"
NUM_WORKERS = 3  # Menos = mais gentil com a API

# Lock para operações thread-safe
progress_lock = threading.Lock()
print_lock = threading.Lock()


def safe_print(*args, **kwargs):
    with print_lock:
        print(*args, **kwargs)


def check_api_health():
    """Verifica se a API SALIC está online. Retorna True se OK."""
    try:
        r = requests.get(f"{SALIC_BASE}/projetos?PRONAC=258723", timeout=10)
        return r.status_code == 200
    except:
        return False


def wait_for_api():
    """Aguarda a API SALIC estar online antes de começar."""
    attempt = 0
    while True:
        try:
            r = requests.get(f"{SALIC_BASE}/projetos?PRONAC=258723", timeout=10)
            if r.status_code == 200:
                print("[OK] API SALIC está online.")
                return True
            elif r.status_code == 503:
                attempt += 1
                wait = min(60 * attempt, 300)  # Backoff até 5 min
                print(f"[AVISO] API SALIC offline (503). Tentativa {attempt}. Aguardando {wait}s...")
                time.sleep(wait)
            else:
                print(f"[AVISO] API SALIC status {r.status_code}. Aguardando 30s...")
                time.sleep(30)
        except Exception as e:
            attempt += 1
            wait = min(60 * attempt, 300)
            print(f"[AVISO] API SALIC indisponível ({e}). Tentativa {attempt}. Aguardando {wait}s...")
            time.sleep(wait)


def create_table():
    with engine.connect() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS captacoes_projeto (
                id SERIAL PRIMARY KEY,
                pronac VARCHAR(20) NOT NULL,
                nome_projeto TEXT,
                uf_projeto VARCHAR(5),
                segmento_projeto TEXT,
                area_projeto TEXT,
                cgccpf_incentivador VARCHAR(20) NOT NULL,
                nome_incentivador TEXT,
                total_doado NUMERIC(15, 2),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(pronac, cgccpf_incentivador)
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_captacoes_cgccpf ON captacoes_projeto(cgccpf_incentivador)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_captacoes_pronac ON captacoes_projeto(pronac)"))
        conn.commit()
    print("[OK] Tabela captacoes_projeto pronta.")


def get_pronacs_to_process():
    with engine.connect() as conn:
        result = conn.execute(text("""
            SELECT DISTINCT pronac FROM doacoes_salic
            WHERE pronac IS NOT NULL AND pronac != ''
            ORDER BY pronac
        """)).fetchall()
    return [r[0] for r in result]


def get_cnpjs_by_pronac():
    cnpj_map = {}
    with engine.connect() as conn:
        result = conn.execute(text("""
            SELECT pronac, array_agg(DISTINCT cgccpf_incentivador) as cnpjs
            FROM doacoes_salic
            WHERE pronac IS NOT NULL AND pronac != ''
            GROUP BY pronac
        """)).fetchall()
        for row in result:
            cnpj_map[row[0]] = set(row[1])
    return cnpj_map


def fetch_and_save_pronac(pronac, known_cnpjs):
    """Busca dados de um PRONAC e salva no banco. Retorna (pronac, n_captacoes, error)."""
    session = requests.Session()
    
    # 1. Buscar projeto na API
    projeto_info = None
    for attempt in range(MAX_RETRIES):
        try:
            resp = session.get(f"{SALIC_BASE}/projetos?PRONAC={pronac}", timeout=15)
            if resp.status_code == 200:
                data = resp.json()
                projs = data.get('_embedded', {}).get('projetos', [])
                if projs:
                    p = projs[0]
                    projeto_info = {
                        'nome': p.get('nome', ''),
                        'uf': p.get('UF', p.get('uf', '')),
                        'segmento': p.get('segmento', ''),
                        'area': p.get('area', ''),
                        'incentivadores_url': p.get('_links', {}).get('incentivadores')
                    }
                break
            elif resp.status_code in (429, 503):
                time.sleep(5 * (attempt + 1))
                continue
            else:
                break
        except Exception:
            if attempt < MAX_RETRIES - 1:
                time.sleep(RETRY_DELAY * (attempt + 1))
    
    if not projeto_info or not projeto_info['incentivadores_url']:
        return (pronac, 0, None)
    
    # 2. Buscar incentivadores do projeto (apenas os que nos interessam)
    captacoes = []
    inc_url = projeto_info['incentivadores_url']
    offset = 0
    max_pages = 20
    found_cnpjs = set()
    pages = 0
    
    while pages < max_pages:
        try:
            r = session.get(f"{inc_url}?limit=100&offset={offset}", timeout=15)
            if r.status_code in (429, 503):
                time.sleep(5 * (pages + 1))
                continue
            if r.status_code != 200:
                break
            inc_data = r.json()
            incs = inc_data.get('_embedded', {}).get('incentivadores', [])
            if not incs:
                break
            
            for i in incs:
                cgccpf = str(i.get('cgccpf', '')).replace('.', '').replace('/', '').replace('-', '')
                if len(cgccpf) >= 11 and cgccpf in known_cnpjs:
                    captacoes.append({
                        'cgccpf': cgccpf,
                        'nome': i.get('nome', ''),
                        'total_doado': float(i.get('total_doado', 0))
                    })
                    found_cnpjs.add(cgccpf)
            
            total_api = inc_data.get('total', 0)
            offset += 100
            pages += 1
            
            if offset >= total_api or found_cnpjs == known_cnpjs:
                break
            
            time.sleep(0.2)
        except Exception:
            break
    
    # 3. Salvar no banco (UPSERT — seguro para re-execução)
    if captacoes:
        try:
            with engine.connect() as conn:
                for c in captacoes:
                    conn.execute(text("""
                        INSERT INTO captacoes_projeto 
                            (pronac, nome_projeto, uf_projeto, segmento_projeto, area_projeto,
                             cgccpf_incentivador, nome_incentivador, total_doado)
                        VALUES (:pronac, :nome_proj, :uf, :seg, :area, :cgccpf, :nome_inc, :total)
                        ON CONFLICT (pronac, cgccpf_incentivador)
                        DO UPDATE SET 
                            total_doado = EXCLUDED.total_doado,
                            nome_projeto = EXCLUDED.nome_projeto,
                            uf_projeto = EXCLUDED.uf_projeto,
                            segmento_projeto = EXCLUDED.segmento_projeto
                    """), {
                        'pronac': pronac,
                        'nome_proj': projeto_info['nome'],
                        'uf': projeto_info['uf'],
                        'seg': projeto_info['segmento'],
                        'area': projeto_info['area'],
                        'cgccpf': c['cgccpf'],
                        'nome_inc': c['nome'],
                        'total': c['total_doado']
                    })
                conn.commit()
        except Exception as e:
            return (pronac, 0, str(e))
    
    return (pronac, len(captacoes), None)


def load_progress():
    if os.path.exists(PROGRESS_FILE):
        with open(PROGRESS_FILE, 'r') as f:
            return json.load(f)
    return {'processed_pronacs': [], 'total_captacoes': 0, 'errors': 0}


def save_progress(progress):
    with open(PROGRESS_FILE, 'w') as f:
        json.dump(progress, f)


def main():
    fresh = '--fresh' in sys.argv
    
    print("=" * 70)
    print("  ETL de Captações por Projeto → PostgreSQL (PARALELO + BLINDADO)")
    print(f"  Workers: {NUM_WORKERS} threads simultâneas")
    print(f"  Iniciado em: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 70)
    
    create_table()
    
    # Aguardar API online ANTES de qualquer operação
    wait_for_api()
    
    pronacs = get_pronacs_to_process()
    total_pronacs = len(pronacs)
    print(f"[INFO] Total de PRONACs: {total_pronacs}")
    
    if total_pronacs == 0:
        print("[AVISO] Nenhum PRONAC. Execute etl_doacoes.py primeiro.")
        return
    
    print("[INFO] Carregando mapa PRONAC → CNPJs...")
    cnpj_map = get_cnpjs_by_pronac()
    print(f"[INFO] {len(cnpj_map)} PRONACs mapeados.")
    
    # TRUNCATE apenas se --fresh e API CONFIRMADA online
    if fresh:
        with engine.connect() as conn:
            conn.execute(text("TRUNCATE TABLE captacoes_projeto"))
            conn.commit()
        # Também limpa progresso
        if os.path.exists(PROGRESS_FILE):
            os.remove(PROGRESS_FILE)
        print("[INFO] Tabela e progresso limpos (--fresh).")
        progress = {'processed_pronacs': [], 'total_captacoes': 0, 'errors': 0}
    else:
        # SEMPRE resume por padrão (NUNCA perde dados)
        progress = load_progress()
        with engine.connect() as conn:
            existing = conn.execute(text("SELECT COUNT(*) FROM captacoes_projeto")).scalar()
        if existing > 0:
            print(f"[INFO] Tabela já tem {existing:,} registros. Usando UPSERT (dados preservados).")
    
    processed_set = set(progress['processed_pronacs'])
    if processed_set:
        print(f"[RESUME] {len(processed_set)} PRONACs já processados, continuando...")
    
    # Filtrar PRONACs não processados
    pending = [(p, cnpj_map.get(p, set())) for p in pronacs if p not in processed_set]
    total_pending = len(pending)
    print(f"[INFO] PRONACs pendentes: {total_pending}")
    
    if total_pending == 0:
        print("[INFO] Todos os PRONACs já foram processados!")
        return
    
    start_time = time.time()
    processed_count = 0
    consecutive_empty_batches = 0
    
    with ThreadPoolExecutor(max_workers=NUM_WORKERS) as executor:
        batch_size = 100
        
        for batch_start in range(0, total_pending, batch_size):
            batch = pending[batch_start:batch_start + batch_size]
            batch_captacoes = 0
            
            futures = {
                executor.submit(fetch_and_save_pronac, pronac, cnpjs): pronac 
                for pronac, cnpjs in batch
            }
            
            for future in as_completed(futures):
                pronac_result, n_capt, error = future.result()
                
                with progress_lock:
                    progress['processed_pronacs'].append(pronac_result)
                    progress['total_captacoes'] += n_capt
                    batch_captacoes += n_capt
                    if error:
                        progress['errors'] += 1
                    processed_count += 1
                
                if processed_count % 20 == 0:
                    elapsed = time.time() - start_time
                    rate = processed_count / max(elapsed, 1)
                    remaining_hrs = (total_pending - processed_count) / max(rate, 0.001) / 3600
                    safe_print(f"  [{len(processed_set) + processed_count}/{total_pronacs}] "
                              f"{processed_count}/{total_pending} | "
                              f"{rate:.1f}/s | ~{remaining_hrs:.1f}h | "
                              f"{progress['total_captacoes']} captações salvas")
            
            # Checkpoint a cada lote
            with progress_lock:
                save_progress(progress)
            
            # PROTEÇÃO: detectar se API caiu durante processamento
            if batch_captacoes == 0:
                consecutive_empty_batches += 1
                if consecutive_empty_batches >= 3:
                    safe_print(f"[ALERTA] {consecutive_empty_batches} lotes sem captações! Verificando API...")
                    if not check_api_health():
                        safe_print("[ALERTA] API SALIC offline! Pausando e aguardando...")
                        wait_for_api()
                        consecutive_empty_batches = 0
            else:
                consecutive_empty_batches = 0
            
            batch_num = batch_start // batch_size + 1
            total_batches = (total_pending + batch_size - 1) // batch_size
            safe_print(f"  [LOTE {batch_num}/{total_batches}] +{batch_captacoes} captações neste lote | "
                       f"Total: {progress['total_captacoes']} | Erros: {progress['errors']}")
    
    # Final
    save_progress(progress)
    elapsed_total = time.time() - start_time
    
    print("\n" + "=" * 70)
    print(f"  ETL CAPTAÇÕES CONCLUÍDO!")
    print(f"  PRONACs processados: {len(progress['processed_pronacs'])}")
    print(f"  Captações salvas: {progress['total_captacoes']}")
    print(f"  Erros: {progress['errors']}")
    print(f"  Tempo total: {elapsed_total/3600:.1f} horas")
    print(f"  Finalizado em: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 70)
    
    # Validação final
    with engine.connect() as conn:
        val = conn.execute(text("""
            SELECT total_doado FROM captacoes_projeto
            WHERE pronac = '258723' AND cgccpf_incentivador = '33000167000101'
        """)).scalar()
        if val:
            status = "✅" if abs(float(val) - 12215000) < 1 else "❌"
            print(f"\n  Validação PRONAC 258723 (Petrobras): R$ {float(val):,.2f} {status}")
        else:
            print(f"\n  ⚠️ PRONAC 258723 não encontrado na tabela (API pode não ter retornado)")
        
        total_records = conn.execute(text("SELECT COUNT(*) FROM captacoes_projeto")).scalar()
        total_valor = conn.execute(text("SELECT COALESCE(SUM(total_doado), 0) FROM captacoes_projeto")).scalar()
        print(f"  Registros totais: {total_records:,}")
        print(f"  Valor total: R$ {float(total_valor):,.2f}")
        
        if total_records == 0:
            print("\n  ❌ ATENÇÃO: 0 registros salvos! A API pode ter estado offline durante todo o processamento.")
            print("  Execute novamente: python etl_captacoes.py")


if __name__ == '__main__':
    main()
