"""
Monitoramento do ETL SALIC — mostra status dos dois ETLs em tempo real.
Rode: python status_etl.py
"""
from sqlalchemy import create_engine, text
from datetime import datetime
import json, os, requests

engine = create_engine('postgresql+psycopg2://postgres:postgres@localhost:5433/salic')

with engine.connect() as conn:
    # ETL 1 - Doações (recibos)
    count1 = conn.execute(text("SELECT COUNT(*) FROM doacoes_salic")).scalar()
    distinct1 = conn.execute(text("SELECT COUNT(DISTINCT cgccpf_incentivador) FROM doacoes_salic")).scalar()
    total1 = conn.execute(text("SELECT COALESCE(SUM(valor), 0) FROM doacoes_salic")).scalar()
    pronacs1 = conn.execute(text("SELECT COUNT(DISTINCT pronac) FROM doacoes_salic")).scalar()

    # ETL 2 - Captações (valores corretos)
    try:
        count2 = conn.execute(text("SELECT COUNT(*) FROM captacoes_projeto")).scalar()
        pronacs2 = conn.execute(text("SELECT COUNT(DISTINCT pronac) FROM captacoes_projeto")).scalar()
        total2 = conn.execute(text("SELECT COALESCE(SUM(total_doado), 0) FROM captacoes_projeto")).scalar()
        com_uf = conn.execute(text("SELECT COUNT(DISTINCT pronac) FROM captacoes_projeto WHERE uf_projeto IS NOT NULL AND uf_projeto != ''")).scalar()
        incs2 = conn.execute(text("SELECT COUNT(DISTINCT cgccpf_incentivador) FROM captacoes_projeto")).scalar()
    except:
        count2 = pronacs2 = com_uf = incs2 = 0
        total2 = 0

# Progresso ETL 2
prog2 = {}
if os.path.exists('etl_captacoes_progress.json'):
    prog2 = json.load(open('etl_captacoes_progress.json'))

checkpoint2 = len(prog2.get('processed_pronacs', []))
# Progresso baseado em PRONACs tentados (checkpoint) — mais preciso
processed2 = max(checkpoint2, pronacs2)
total_target = pronacs1  # Total alvo = PRONACs do ETL 1
pct = (processed2 / total_target * 100) if total_target > 0 else 0
bar_len = 30
filled = int(bar_len * min(processed2, total_target) / max(total_target, 1))
bar = '█' * filled + '░' * (bar_len - filled)

# Health check API
try:
    r = requests.get("https://api.salic.cultura.gov.br/api/v1/projetos?PRONAC=258723", timeout=5)
    api_status = f"🟢 Online ({r.status_code})" if r.status_code == 200 else f"🔴 Offline ({r.status_code})"
except:
    api_status = "🔴 Indisponível"

print()
print("╔══════════════════════════════════════════════════╗")
print("║              STATUS ETL SALIC                    ║")
print(f"║     {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}                        ║")
print(f"║     API SALIC: {api_status:<33}║")
print("╠══════════════════════════════════════════════════╣")
print("║  ETL 1 — Doações (recibos com datas)  ✅        ║")
print(f"║    Doações:        {count1:>10,}                  ║")
print(f"║    Incentivadores: {distinct1:>10,}                  ║")
print(f"║    PRONACs:        {pronacs1:>10,}                  ║")
print(f"║    Valor:      R$ {float(total1):>15,.2f}            ║")
print("╠══════════════════════════════════════════════════╣")
print("║  ETL 2 — Captações (valores VersaLIC)           ║")
print(f"║    [{bar}] {pct:5.1f}%     ║")
print(f"║    Processados: {processed2:>6,} / {total_target:>6,} PRONACs     ║")
print(f"║    Captações:      {count2:>10,}                  ║")
print(f"║    Incentivadores: {incs2:>10,}                  ║")
print(f"║    PRONACs com UF: {com_uf:>10,}                  ║")
print(f"║    Valor:      R$ {float(total2):>15,.2f}            ║")
print(f"║    Erros:          {prog2.get('errors',0):>10,}                  ║")
print("╚══════════════════════════════════════════════════╝")
print()
print("Execute novamente para atualizar: python status_etl.py")
