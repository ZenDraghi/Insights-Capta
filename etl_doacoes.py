"""
ETL de Doações SALIC → PostgreSQL Local
========================================
Percorre todos os incentivadores da base local (incentivadores_cnpj),
busca suas doações na API SALIC, filtra por 2021-2025 e salva no PostgreSQL.

Uso: python etl_doacoes.py
     python etl_doacoes.py --resume  (retoma de onde parou)
"""

import requests
import time
import sys
import json
import os
from datetime import datetime
from sqlalchemy import create_engine, text
from functools import partial
from dotenv import load_dotenv

# Forçar flush em todos os prints (evita buffering no terminal)
print = partial(print, flush=True)

load_dotenv()

DATABASE_URL = os.getenv('DATABASE_URL', 'postgresql+psycopg2://postgres:postgres@localhost:5433/salic')
engine = create_engine(DATABASE_URL, pool_pre_ping=True)

ANO_INICIO = 2021
ANO_FIM = 2025
SALIC_BASE = "https://api.salic.cultura.gov.br/api/v1"
PAGE_SIZE = 100
MAX_RETRIES = 3
RETRY_DELAY = 2  # segundos

# Arquivo de progresso para permitir retomada
PROGRESS_FILE = "etl_progress.json"


def create_table():
    """Cria a tabela de doações se não existir."""
    with engine.connect() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS doacoes_salic (
                id SERIAL PRIMARY KEY,
                cgccpf_incentivador VARCHAR(20) NOT NULL,
                nome_incentivador TEXT,
                pronac VARCHAR(20),
                valor NUMERIC(15, 2),
                data_recibo DATE,
                nome_projeto TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """))
        
        # Índices para performance
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS idx_doacoes_cgccpf ON doacoes_salic(cgccpf_incentivador)
        """))
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS idx_doacoes_pronac ON doacoes_salic(pronac)
        """))
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS idx_doacoes_data ON doacoes_salic(data_recibo)
        """))
        conn.commit()
    print("[OK] Tabela doacoes_salic criada/verificada com índices.")


def get_incentivadores():
    """Busca todos os incentivadores da base local."""
    with engine.connect() as conn:
        result = conn.execute(text("""
            SELECT cgccpf, nome 
            FROM incentivadores_cnpj 
            WHERE cgccpf IS NOT NULL AND cgccpf != ''
            ORDER BY total_doado::numeric DESC NULLS LAST
        """)).fetchall()
    return [(r[0], r[1]) for r in result]


def get_doacoes_url(cnpj):
    """Obtém a URL de doações de um incentivador pelo CNPJ."""
    url = f"{SALIC_BASE}/incentivadores?limit=1&cgccpf={cnpj}"
    for attempt in range(MAX_RETRIES):
        try:
            resp = requests.get(url, timeout=10)
            if resp.status_code == 200:
                data = resp.json()
                incs = data.get('_embedded', {}).get('incentivadores', [])
                if incs:
                    return incs[0].get('_links', {}).get('doacoes')
            elif resp.status_code == 429:
                time.sleep(5)
                continue
            return None
        except Exception as e:
            if attempt < MAX_RETRIES - 1:
                time.sleep(RETRY_DELAY)
            continue
    return None


def fetch_doacoes_incentivador(doacoes_url, cnpj, nome):
    """Baixa todas as doações de um incentivador filtradas por 2021-2025.
    
    Usa paginação FORWARD (offset 0 → final) e lê TODAS as páginas.
    A filtragem por data é feita apenas ao salvar, nunca parando a paginação.
    """
    doacoes_filtradas = []
    
    # Passo 1: Descobrir total
    total_items = 0
    for attempt in range(MAX_RETRIES):
        try:
            resp = requests.get(f"{doacoes_url}?limit=1", timeout=10)
            if resp.status_code == 200:
                total_items = resp.json().get('total', 0)
                break
            elif resp.status_code == 429:
                time.sleep(5)
                continue
            else:
                return []
        except:
            if attempt < MAX_RETRIES - 1:
                time.sleep(RETRY_DELAY)
            else:
                return []
    
    if total_items == 0:
        return []
    
    # Passo 2: Paginação FORWARD — lê todas as páginas do início ao fim
    offset = 0
    pages = 0
    max_pages = 500  # Trava: máximo 50.000 doações por incentivador
    
    while offset < total_items and pages < max_pages:
        page = []
        for attempt in range(MAX_RETRIES):
            try:
                resp = requests.get(f"{doacoes_url}?limit={PAGE_SIZE}&offset={offset}", timeout=15)
                if resp.status_code == 200:
                    page = resp.json().get('_embedded', {}).get('doacoes', [])
                    break
                elif resp.status_code == 429:
                    time.sleep(5)
                    continue
                else:
                    page = []
                    break
            except:
                if attempt < MAX_RETRIES - 1:
                    time.sleep(RETRY_DELAY)
                else:
                    page = []
                    break
        
        if not page:
            break
        
        # Filtra por data MAS NÃO PARA de paginar
        for d in page:
            data_recibo = d.get('data_recibo', '')
            if not data_recibo:
                continue
            ano = int(data_recibo[:4])
            if ANO_INICIO <= ano <= ANO_FIM:
                doacoes_filtradas.append({
                    'cgccpf_incentivador': cnpj,
                    'nome_incentivador': nome,
                    'pronac': d.get('PRONAC', ''),
                    'valor': d.get('valor', 0),
                    'data_recibo': data_recibo,
                    'nome_projeto': d.get('nome_projeto', '')
                })
        
        pages += 1
        offset += PAGE_SIZE
        
        # Pequena pausa para não sobrecarregar a API
        time.sleep(0.3)
    
    return doacoes_filtradas


def save_doacoes(doacoes_list):
    """Insere lote de doações no PostgreSQL."""
    if not doacoes_list:
        return
    
    with engine.connect() as conn:
        for d in doacoes_list:
            conn.execute(text("""
                INSERT INTO doacoes_salic (cgccpf_incentivador, nome_incentivador, pronac, valor, data_recibo, nome_projeto)
                VALUES (:cgccpf, :nome, :pronac, :valor, :data, :projeto)
            """), {
                'cgccpf': d['cgccpf_incentivador'],
                'nome': d['nome_incentivador'],
                'pronac': d['pronac'],
                'valor': d['valor'],
                'data': d['data_recibo'],
                'projeto': d['nome_projeto']
            })
        conn.commit()


def load_progress():
    """Carrega o progresso anterior se existir."""
    if os.path.exists(PROGRESS_FILE):
        with open(PROGRESS_FILE, 'r') as f:
            return json.load(f)
    return {'processed_cnpjs': [], 'total_doacoes': 0, 'errors': 0}


def save_progress(progress):
    """Salva o progresso atual."""
    with open(PROGRESS_FILE, 'w') as f:
        json.dump(progress, f)


def main():
    resume = '--resume' in sys.argv
    
    print("=" * 70)
    print("  ETL de Doações SALIC → PostgreSQL Local")
    print(f"  Período: {ANO_INICIO} - {ANO_FIM}")
    print(f"  Iniciado em: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 70)
    
    # Criar tabela
    create_table()
    
    # Carregar incentivadores
    incentivadores = get_incentivadores()
    total_inc = len(incentivadores)
    print(f"[INFO] Total de incentivadores a processar: {total_inc}")
    
    # Carregar progresso
    progress = load_progress() if resume else {'processed_cnpjs': [], 'total_doacoes': 0, 'errors': 0}
    processed_set = set(progress['processed_cnpjs'])
    
    if resume and processed_set:
        print(f"[RESUME] Retomando... {len(processed_set)} já processados, {progress['total_doacoes']} doações salvas.")
    elif not resume:
        # Limpar tabela se não for retomada
        with engine.connect() as conn:
            conn.execute(text("TRUNCATE TABLE doacoes_salic"))
            conn.commit()
        print("[INFO] Tabela doacoes_salic limpa para nova extração.")
    
    start_time = time.time()
    
    for idx, (cnpj, nome) in enumerate(incentivadores):
        # Pular já processados
        if cnpj in processed_set:
            continue
        
        # Progresso visual
        elapsed = time.time() - start_time
        rate = (idx + 1) / max(elapsed, 1)
        remaining = (total_inc - idx) / max(rate, 0.001)
        
        print(f"[{idx+1}/{total_inc}] {nome[:45]:<45} (CNPJ: {cnpj}) ", end="", flush=True)
        
        try:
            # Buscar URL de doações
            doacoes_url = get_doacoes_url(cnpj)
            
            if not doacoes_url:
                print("→ sem doações registradas")
                progress['processed_cnpjs'].append(cnpj)
                if (idx + 1) % 50 == 0:
                    save_progress(progress)
                continue
            
            # Baixar doações filtradas
            doacoes = fetch_doacoes_incentivador(doacoes_url, cnpj, nome)
            
            if doacoes:
                save_doacoes(doacoes)
                progress['total_doacoes'] += len(doacoes)
                print(f"→ {len(doacoes)} doações salvas ✓")
            else:
                print("→ 0 doações no período")
            
            progress['processed_cnpjs'].append(cnpj)
            
        except Exception as e:
            print(f"→ ERRO: {str(e)[:60]}")
            progress['errors'] += 1
            progress['processed_cnpjs'].append(cnpj)
        
        # Salvar progresso a cada 50 incentivadores
        if (idx + 1) % 50 == 0:
            save_progress(progress)
            hrs = remaining / 3600
            print(f"  [CHECKPOINT] {progress['total_doacoes']} doações no total | ~{hrs:.1f}h restantes | {progress['errors']} erros")
    
    # Progresso final
    save_progress(progress)
    elapsed_total = time.time() - start_time
    
    print("\n" + "=" * 70)
    print(f"  ETL CONCLUÍDO!")
    print(f"  Incentivadores processados: {len(progress['processed_cnpjs'])}")
    print(f"  Doações salvas (2021-2025): {progress['total_doacoes']}")
    print(f"  Erros: {progress['errors']}")
    print(f"  Tempo total: {elapsed_total/3600:.1f} horas")
    print(f"  Finalizado em: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 70)
    
    # Estatísticas finais
    with engine.connect() as conn:
        count = conn.execute(text("SELECT COUNT(*) FROM doacoes_salic")).scalar()
        total_val = conn.execute(text("SELECT SUM(valor) FROM doacoes_salic")).scalar()
        distinct_inc = conn.execute(text("SELECT COUNT(DISTINCT cgccpf_incentivador) FROM doacoes_salic")).scalar()
        print(f"\n  Registros na tabela: {count}")
        print(f"  Incentivadores únicos com doações: {distinct_inc}")
        print(f"  Valor total: R${total_val:,.2f}" if total_val else "  Valor total: R$0")


if __name__ == '__main__':
    main()
