from flask import Flask, render_template, request, jsonify
import sqlite3
import os
import requests
import feedparser
from urllib.parse import quote_plus
from datetime import datetime
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

load_dotenv()

app = Flask(__name__)
DB_FILE = 'database.db'

# Conexão com PostgreSQL Local para os dados Cultura/SALIC
DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql+psycopg2://postgres:postgres@localhost:5433/salic")
try:
    db_engine = create_engine(DATABASE_URL, pool_pre_ping=True)
except Exception as e:
    print("Database Connection Error:", e)
    db_engine = None


def init_db():
    conn = sqlite3.connect(DB_FILE)
    c = conn.cursor()
    c.execute('''
        CREATE TABLE IF NOT EXISTS companies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cnpj TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL
        )
    ''')
    conn.commit()
    conn.close()

if not os.path.exists(DB_FILE):
    init_db()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/companies', methods=['GET'])
def get_companies():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute('SELECT * FROM companies ORDER BY name')
    rows = c.fetchall()
    conn.close()
    
    companies = [{'id': r['id'], 'cnpj': r['cnpj'], 'name': r['name']} for r in rows]
    return jsonify(companies)

@app.route('/api/companies', methods=['POST'])
def add_company():
    data = request.json
    cnpj = data.get('cnpj')
    name = data.get('name')
    
    if not cnpj or not name:
        return jsonify({'error': 'CNPJ and Name are required'}), 400
        
    try:
        conn = sqlite3.connect(DB_FILE)
        c = conn.cursor()
        c.execute('INSERT INTO companies (cnpj, name) VALUES (?, ?)', (cnpj, name))
        conn.commit()
        company_id = c.lastrowid
        conn.close()
        return jsonify({'id': company_id, 'cnpj': cnpj, 'name': name}), 201

    except sqlite3.IntegrityError:
        return jsonify({'error': 'Empresa com este CNPJ já foi adicionada.'}), 409
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/companies/<cnpj>', methods=['DELETE'])
def delete_company_by_cnpj(cnpj):
    try:
        conn = sqlite3.connect(DB_FILE)
        c = conn.cursor()
        c.execute('DELETE FROM companies WHERE cnpj = ?', (cnpj,))
        conn.commit()
        conn.close()
        return jsonify({'success': True, 'message': 'Empresa removida com sucesso'})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/salic/search', methods=['GET'])
def search_salic_company():
    query = request.args.get('q', '')
    if len(query) < 3:
        return jsonify({'success': False, 'results': []})
        
    try:
        # Dicionário intermediário para desduplicar por CNPJ
        empresas_encontradas = {}

        # 1. TENTA BUSCAR NO BANCO LOCAL POSTGRESQL (CULTURA)
        try:
            if db_engine:
                with db_engine.connect() as conn:
                    # Busca por nome (ILIKE) ou CNPJ exato — apenas empresas COM doações
                    sql_query = text("""
                        SELECT i.cgccpf, i.nome, i.uf, i.tipo_pessoa, i.total_doado 
                        FROM incentivadores_cnpj i
                        WHERE (i.nome ILIKE :q OR i.cgccpf = :q_exact)
                          AND EXISTS (
                              SELECT 1 FROM doacoes_salic d 
                              WHERE d.cgccpf_incentivador = i.cgccpf
                          )
                        ORDER BY i.total_doado::numeric DESC NULLS LAST
                        LIMIT 10
                    """)
                    result = conn.execute(sql_query, {"q": f"%{query}%", "q_exact": query})
                    
                    for row in result:
                        cnpj = str(row.cgccpf).strip().zfill(14)
                        empresas_encontradas[cnpj] = {
                            'nome': row.nome or '',
                            'cnpj': cnpj,
                            'uf': row.uf or '',
                            'tipo': row.tipo_pessoa or 'Jurídica',
                            'total_doado': float(row.total_doado) if row.total_doado else 0
                        }
        except Exception as e_cult:
            print("Erro no DB query Autocomplete:", e_cult)
            pass

        # 2. TENTA BUSCAR NA API DO ESPORTE (LOCAL)
        try:
            url_esporte = f"http://localhost:8000/companies/search?q={quote_plus(query)}&limit=10"
            resp_esporte = requests.get(url_esporte, timeout=1)
            if resp_esporte.status_code == 200:
                data_esp = resp_esporte.json()
                if 'results' in data_esp:
                    for obj in data_esp['results']:
                        cnpj_esp = str(obj.get('cnpj', ''))
                        if len(cnpj_esp) == 14 and cnpj_esp not in empresas_encontradas:
                            # Se não achou na cultura, injeta como nova opção pro FrontEnd
                            empresas_encontradas[cnpj_esp] = {
                                'nome': obj.get('name', ''),
                                'cnpj': cnpj_esp,
                                'uf': '-',
                                'tipo': 'Jurídica',
                                'total_doado': 0 # Simplificado para autocomplete
                            }
        except Exception as e_esp:
            print("Erro no fetch do Esporte Autocomplete:", e_esp)
            pass

        # Converte o mapa desduplicado de volta pra Lista
        results = list(empresas_encontradas.values())

        # Ordena alfabeticamente para ficar bonitinho caso tenham vindo das duas fontes
        results.sort(key=lambda x: str(x.get('nome', '')).lower())
        
        # Corta no máximo em 12 resultados e envia pro Front
        return jsonify({'success': True, 'results': results[:12]})
        # Contornar o bloco Try/Except Orfão de Cima
    except Exception as e:
         return jsonify({'success': False, 'error': str(e)})
@app.route('/api/news/<name>', methods=['GET'])
def get_news(name):
    # Notícias Corporativas recentes
    agora = datetime.now()
    dois_anos_atras = agora - datetime.timedelta(days=2*365) if hasattr(datetime, 'timedelta') else agora # Fallback if timedelta not present, but it will be since we use datetime object
    # Actually wait, datetime is imported, so datetime.now() works but timedelta needs to be imported or we can just import timedelta at the top and do `from datetime import datetime, timedelta`.
    # Let me just replace the chunk with correct datetime code:
    import datetime as dt
    agora = dt.datetime.now()
    dois_anos_atras = agora - dt.timedelta(days=2*365)
    data_limite_str = dois_anos_atras.strftime("%Y-%m-%d")

    clean_name = name.replace('/', ' ').replace('-', ' ').replace('&', 'e')
    
    # Pesquisa Ampla de Notícia Pura (sem travar por site)
    query = quote_plus(f'"{clean_name}" after:{data_limite_str}')
    url = f"https://news.google.com/rss/search?q={query}&hl=pt-BR&gl=BR&ceid=BR:pt-419"
    try:
        req = requests.get(url, timeout=5)
        feed = feedparser.parse(req.content)
        news_list = []
        for entry in feed.entries:  
            news_list.append({
                'title': entry.title,
                'link': entry.link,
                'published': entry.published,
                'published_parsed': entry.published_parsed, # para ordenação
                'source': entry.source.title if hasattr(entry, 'source') else 'Google News'
            })
            
        # Ordenar as notícias da mais recente para a mais antiga e pegar as top 15
        news_list.sort(key=lambda x: x['published_parsed'] if x.get('published_parsed') else time.localtime(), reverse=True)
        news_list = news_list[:15]
        
        # Oculta o objeto the time.struct_time pois não é serializável em JSON
        for n in news_list:
             if 'published_parsed' in n:
                  del n['published_parsed']

        return jsonify({'success': True, 'news': news_list, 'search_url': f"https://news.google.com/search?q={query}&hl=pt-BR&gl=BR&ceid=BR:pt-419"})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

@app.route('/api/editais/<company_name>', methods=['GET'])
def get_editais(company_name):
    query = quote_plus(f'"{company_name}" (edital OR "lei de incentivo" OR patrocinio OR seleção) after:2024-01-01')
    url = f"https://news.google.com/rss/search?q={query}&hl=pt-BR&gl=BR&ceid=BR:pt-419"
    try:
        feed = feedparser.parse(url)
        editais_list = []
        for entry in feed.entries[:8]:  # Últimos 8 editais no radar
            editais_list.append({
                'title': entry.title,
                'link': entry.link,
                'published': entry.published,
                'source': entry.source.title if hasattr(entry, 'source') else 'Google News'
            })
        return jsonify({'success': True, 'editais': editais_list})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})


import re

def parse_segmento(nome_projeto):
    nome_lower = nome_projeto.lower()
    if re.search(r'\b(música|coral|ópera|sinfônica|festival|show)\b', nome_lower):
        return 'Música e Eventos'
    if re.search(r'\b(museu|históric|patrimônio|restauro|memória)\b', nome_lower):
        return 'Patrimônio Histórico'
    if re.search(r'\b(teatro|cênic|dança|espetáculo|peça)\b', nome_lower):
        return 'Artes Cênicas'
    if re.search(r'\b(filme|curta|longa|cinema|documentário|audiovisual)\b', nome_lower):
        return 'Audiovisual'
    if re.search(r'\b(livro|literatura|leitura|poesia|biblioteca|bienal)\b', nome_lower):
        return 'Literatura'
    if re.search(r'\b(exposição|arte|plástica|fotografia|galeria)\b', nome_lower):
        return 'Artes Visuais'
    # Fallback se nenhuma keyword bater
    return 'Não Informado'

def parse_segmento_esporte(nome_projeto):
    nome_lower = nome_projeto.lower()
    if re.search(r'\b(futebol|futsal|copa|championship|soccer|pelada)\b', nome_lower):
        return 'Futebol'
    if re.search(r'\b(corrida|maratona|atletismo|run|runners|triathlon)\b', nome_lower):
        return 'Atletismo e Corridas'
    if re.search(r'\b(stock|automobilismo|f4|rally|kart|motocross)\b', nome_lower):
        return 'Automobilismo'
    if re.search(r'\b(vôlei|basquete|tênis|handebol|natação|skate|surf)\b', nome_lower):
        return 'Modalidades Olímpicas'
    if re.search(r'\b(social|inclusivo|cidadania|educa|formação|escola)\b', nome_lower):
        return 'Desporto Educacional/Inclusivo'
    if re.search(r'\b(jiu|judô|karatê|boxe|mma|luta|taekwondo)\b', nome_lower):
        return 'Artes Marciais'
    return 'Esporte Geral'

@app.route('/api/salic/<cnpj>', methods=['GET'])
def get_salic_data(cnpj):
    try:
        # ============================================================
        # FONTE LOCAL: Busca doações na tabela doacoes_salic (PostgreSQL)
        # Substitui as chamadas paginadas à API SALIC por query direta.
        # ============================================================
        doacoes = []
        projetos = []

        ano_atual = datetime.now().year
        ano_corte = 2021  # Período fixo da base local (ETL 2021-2025)

        # Trava de anos exibidos no gráfico (mesmo se zero)
        anos_investimento = {str(ano): 0 for ano in range(ano_corte, ano_atual + 1)}

        if db_engine:
            try:
                cnpj_clean = re.sub(r"\D", "", cnpj)
                cnpj_raiz = cnpj_clean[:8]
                with db_engine.connect() as conn:
                    # ============================================================
                    # FONTE ÚNICA SÓLIDA: doacoes_salic (recibos)
                    # Agrupamos por PRONAC. Onde houver projetos_app, pegamos
                    # nome e uf. Se não, usamos o PRONAC como nome temporário.
                    # ============================================================
                    rows = conn.execute(text("""
                        SELECT 
                            ds.pronac, 
                            MAX(COALESCE(pa.nome, cp.nome_projeto, ds.nome_projeto)) as nome_projeto,
                            MAX(COALESCE(pa.uf, cp.uf_projeto, 'Não Informado')) as uf_projeto,
                            MAX(COALESCE(pa.segmento, cp.segmento_projeto)) as segmento_projeto,
                            MAX(cp.area_projeto) as area_projeto,
                            SUM(ds.valor) as total_doado,
                            MAX(ds.data_recibo) as max_data,
                            MIN(ds.data_recibo) as min_data
                        FROM doacoes_salic ds
                        LEFT JOIN captacoes_projeto cp ON ds.pronac = cp.pronac AND ds.cgccpf_incentivador = cp.cgccpf_incentivador
                        LEFT JOIN projetos_app pa ON ds.pronac = pa.pronac
                        WHERE ds.cgccpf_incentivador LIKE :cnpj_raiz || '%'
                        GROUP BY ds.pronac
                        ORDER BY total_doado DESC
                    """), {"cnpj_raiz": cnpj_raiz}).fetchall()

                    recibos = conn.execute(text("""
                        SELECT pronac, valor, data_recibo
                        FROM doacoes_salic
                        WHERE cgccpf_incentivador LIKE :cnpj_raiz || '%'
                        ORDER BY data_recibo DESC
                    """), {"cnpj_raiz": cnpj_raiz}).fetchall()

                    unidades_db = conn.execute(text("""
                        SELECT cgccpf_incentivador, MAX(nome_incentivador) as nome, SUM(valor) as total
                        FROM doacoes_salic
                        WHERE cgccpf_incentivador LIKE :cnpj_raiz || '%'
                        GROUP BY cgccpf_incentivador
                        ORDER BY total DESC
                    """), {"cnpj_raiz": cnpj_raiz}).fetchall()

                    unidades = [{'cnpj': r[0], 'nome': r[1], 'valor': float(r[2])} for r in unidades_db]

            except Exception as e_db:
                print("Erro ao buscar dados locais:", e_db)
                rows = []
                recibos = []
                unidades = []

        if rows:
            # Sazonalidade (usa DATAS dos recibos)
            sazonalidade = {'consolidado': {}}
            for y_saz in range(ano_corte, ano_atual + 1):
                sazonalidade[str(y_saz)] = {}

            localidade = {'consolidado': {}}
            for y_loc in range(ano_corte, ano_atual + 1):
                localidade[str(y_loc)] = {}

            # Processar recibos para sazonalidade e histórico
            for r in recibos:
                data_recibo = str(r.data_recibo) if r.data_recibo else '2021-01-01'
                ano_rcb = int(data_recibo[:4])
                mes = data_recibo[5:7] if len(data_recibo) >= 7 else '01'
                valor_rcb = float(r.valor) if r.valor else 0

                if ano_rcb >= ano_corte:
                    # Sazonalidade contagem
                    sazonalidade['consolidado'][mes] = sazonalidade['consolidado'].get(mes, 0) + 1
                    if str(ano_rcb) in sazonalidade:
                        sazonalidade[str(ano_rcb)][mes] = sazonalidade[str(ano_rcb)].get(mes, 0) + 1
                    
                    # Histórico Curva de Aportes
                    a_str = str(ano_rcb)
                    if a_str in anos_investimento:
                        anos_investimento[a_str] += valor_rcb

            # Processar captações → projetos (agora baseado primariamente em doacoes_salic)
            for r in rows:
                pronac = str(r.pronac).strip() if r.pronac else ''
                valor = float(r.total_doado) if r.total_doado else 0
                nome = r.nome_projeto or f'Projeto PRONAC {pronac}'
                uf = r.uf_projeto or 'Não Informado'
                segmento_db = r.segmento_projeto or ''
                area_db = r.area_projeto or ''
                segmento = segmento_db if segmento_db else parse_segmento(nome)

                data_max = str(r.max_data) if r.max_data else '2021-01-01'
                ano_proj = str(int(data_max[:4])) if data_max else str(ano_atual)

                projetos.append({
                    'nome': nome,
                    'ano': ano_proj,
                    'segmento': segmento,
                    'valor': valor,
                    'pronac': pronac,
                    'uf': uf
                })

                # Localidade (usando UF da captação - direto do projeto)
                if uf not in localidade['consolidado']:
                    localidade['consolidado'][uf] = {'total': 0, 'projetos': []}
                localidade['consolidado'][uf]['total'] += valor
                localidade['consolidado'][uf]['projetos'].append({'nome': nome, 'valor': valor})

                if ano_proj not in localidade:
                    localidade[ano_proj] = {}
                if uf not in localidade[ano_proj]:
                    localidade[ano_proj][uf] = {'total': 0, 'projetos': []}
                localidade[ano_proj][uf]['total'] += valor
                localidade[ano_proj][uf]['projetos'].append({'nome': nome, 'valor': valor})

        if len(projetos) == 0:
            return jsonify({'success': True, 'projetos': [], 'total': 0, 'ticket_medio': 0, 'historico': {}})

        total_5_anos = sum([p['valor'] for p in projetos])
        ticket_medio = total_5_anos / len(projetos) if len(projetos) > 0 else 0

        # --- MOTOR DE ANALYTICS SALIC (Inteligência de Captação) ---
        ticket_maior = max([p['valor'] for p in projetos]) if projetos else 0
        ticket_menor = min([p['valor'] for p in projetos]) if projetos else 0

        # Segmentação Cultural (Preferências da empresa)
        segmentacao = {'consolidado': {}}
        for a in range(ano_corte, ano_atual + 1):
            segmentacao[str(a)] = {}

        # Fidelidade (Eles aprovam os mesmos projetos sempre?)
        fidelidade = {}

        for p in projetos:
            ano_p = p['ano']
            v_projeto = p['valor']
            n_projeto = p['nome']
            seg = p['segmento']

            segmentacao['consolidado'][seg] = segmentacao['consolidado'].get(seg, 0) + v_projeto

            if ano_p in segmentacao:
               segmentacao[ano_p][seg] = segmentacao[ano_p].get(seg, 0) + v_projeto

            if n_projeto in fidelidade:
                fidelidade[n_projeto] += 1
            else:
                fidelidade[n_projeto] = 1
        projetos_fieis = {k: v for k, v in fidelidade.items() if v > 1}
        # -----------------------------------------------------------

        # --- INTEGRAÇÃO API ESPORTE (Hub Multi-Lei) ---
        esporte_data = None
        try:
            cnpj_clean = re.sub(r"\D", "", cnpj)
            req_esporte = requests.get(f"http://localhost:8000/companies/{cnpj_clean}/donations?start={ano_corte}-01-01", timeout=4)
            if req_esporte.status_code == 200:
                json_esporte = req_esporte.json()
                if 'summary' in json_esporte and 'results' in json_esporte:
                    projetos_esp = json_esporte['results']

                    segmentacao_esporte = {}
                    localidade_esporte = {'consolidado': {}}
                    for a in range(ano_corte, ano_atual + 1):
                        localidade_esporte[str(a)] = {}

                    for p_esp in projetos_esp:
                        nome_p_esp = p_esp.get('project_name', '')
                        seg_esp = parse_segmento_esporte(nome_p_esp)
                        p_esp['segmento_esporte'] = seg_esp
                        val_esp = p_esp.get('total_brl', 0)
                        uf_esp = p_esp.get('proponent_uf', 'Não Informado')
                        if uf_esp == 'N/A' or not uf_esp: uf_esp = 'Não Informado'

                        segmentacao_esporte[seg_esp] = segmentacao_esporte.get(seg_esp, 0) + val_esp

                        if uf_esp not in localidade_esporte['consolidado']:
                            localidade_esporte['consolidado'][uf_esp] = {'total': 0, 'projetos': []}
                        localidade_esporte['consolidado'][uf_esp]['total'] += val_esp

                    sazonalidade_esporte = {'consolidado': {}}
                    for a in range(ano_corte, ano_atual + 1):
                        sazonalidade_esporte[str(a)] = {}

                    esporte_data = {
                        'total': json_esporte['summary'].get('total_brl', 0),
                        'projetos': projetos_esp,
                        'historico': {str(year): 0 for year in range(ano_corte, ano_atual + 1)},
                        'segmentacao': segmentacao_esporte,
                        'sazonalidade': sazonalidade_esporte,
                        'localidade': localidade_esporte
                    }

                    # Fetch extra: Timeseries de Esportes para o Gráfico Histórico
                    try:
                        req_ts = requests.get(f"http://localhost:8000/companies/{cnpj_clean}/timeseries?start={ano_corte}-01-01", timeout=3)
                        if req_ts.status_code == 200:
                            ts_data = req_ts.json()
                            for item in ts_data.get('series', []):
                                month_str = item.get('month', '')
                                if len(month_str) >= 7:
                                    y_str = month_str[:4]
                                    m_str = month_str[5:7]
                                    count = item.get('donations_count', 0)
                                    if y_str in esporte_data['historico']:
                                        esporte_data['historico'][y_str] += item.get('total_brl', 0)

                                    sazonalidade_esporte['consolidado'][m_str] = sazonalidade_esporte['consolidado'].get(m_str, 0) + count
                                    if y_str in sazonalidade_esporte:
                                        sazonalidade_esporte[y_str][m_str] = sazonalidade_esporte[y_str].get(m_str, 0) + count
                    except Exception as e_ts:
                        print("Erro no timeseries de esporte:", e_ts)
                        pass
        except Exception as ex:
            print("Erro silencioso na API Esporte:", ex)
            pass

        return jsonify({
            'success': True,
            'projetos': projetos,
            'unidades_pagadoras': unidades if 'unidades' in locals() else [],
            'total': total_5_anos,
            'ticket_medio': ticket_medio,
            'ticket_maior': ticket_maior,
            'ticket_menor': ticket_menor,
            'sazonalidade': sazonalidade if 'sazonalidade' in locals() else {},
            'localidade': localidade if 'localidade' in locals() else {},
            'segmentacao': segmentacao if 'segmentacao' in locals() else {},
            'fidelidade': projetos_fieis if 'projetos_fieis' in locals() else {},
            'historico': anos_investimento if 'anos_investimento' in locals() else {},
            'esporte': esporte_data
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

# =====================================================================
# ENDPOINTS DO PAINEL DE MERCADO CONSOLIDADO
# =====================================================================

def build_mercado_where_clause(params, prefix=''):
    clauses = []
    bind = {}
    ano = params.get('ano')
    cnpj = params.get('cnpj')
    
    if ano:
        clauses.append(f"EXTRACT(YEAR FROM {prefix}data_recibo) = :ano")
        bind['ano'] = int(ano)
    if cnpj:
        # If CNPJ is exactly 8 digits or user provided a root CNPJ format, use LIKE
        cnpj_clean = ''.join(filter(str.isdigit, cnpj))
        if len(cnpj_clean) <= 8:
            clauses.append(f"{prefix}cgccpf_incentivador LIKE :cnpj || '%'")
            bind['cnpj'] = cnpj_clean[:8]
        else:
            clauses.append(f"{prefix}cgccpf_incentivador = :cnpj")
            bind['cnpj'] = cnpj_clean
        
    where_str = "WHERE " + " AND ".join(clauses) if clauses else ""
    return where_str, bind

@app.route('/api/mercado/resumo', methods=['GET'])
def mercado_resumo():
    """Cards de resumo do mercado inteiro (ou filtrado por empresa/ano)."""
    if not db_engine:
        return jsonify({'success': False, 'error': 'DB offline'}), 503

    try:
        where_str, bind = build_mercado_where_clause(request.args)

        with db_engine.connect() as conn:
            row = conn.execute(text(f"""
                SELECT
                    COUNT(DISTINCT cgccpf_incentivador) as total_incentivadores,
                    COUNT(DISTINCT pronac) as total_projetos,
                    COALESCE(SUM(valor), 0) as volume_total,
                    COUNT(*) as total_doacoes
                FROM doacoes_salic
                {where_str}
            """), bind).fetchone()

            # Anos distintos para dropdown (sem repetição)
            anos = conn.execute(text("""
                SELECT DISTINCT EXTRACT(YEAR FROM data_recibo)::int as ano
                FROM doacoes_salic
                WHERE data_recibo IS NOT NULL
                GROUP BY ano
                ORDER BY ano DESC
            """)).fetchall()

        return jsonify({
            'success': True,
            'total_incentivadores': row.total_incentivadores,
            'total_projetos': row.total_projetos,
            'volume_total': float(row.volume_total),
            'total_doacoes': row.total_doacoes,
            'filtros': {
                'anos': [r[0] for r in anos]
            }
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/mercado/empresas', methods=['GET'])
def mercado_empresas():
    """Lista de empresas incentivadoras para o dropdown de busca."""
    if not db_engine:
        return jsonify({'success': False, 'error': 'DB offline'}), 503

    try:
        q = request.args.get('q', '').strip()
        with db_engine.connect() as conn:
            if q and len(q) >= 2:
                # Busca filtrada por nome ou CNPJ
                rows = conn.execute(text("""
                    SELECT MIN(cgccpf_incentivador) as cnpj,
                           MAX(nome_incentivador) as nome
                    FROM doacoes_salic
                    WHERE UPPER(nome_incentivador) LIKE UPPER(:q)
                       OR cgccpf_incentivador LIKE :q || '%'
                    GROUP BY SUBSTRING(cgccpf_incentivador, 1, 8)
                    ORDER BY SUM(valor) DESC
                    LIMIT 20
                """), {'q': f"%{q}%"}).fetchall()
            else:
                # Top N sem filtro
                rows = conn.execute(text("""
                    SELECT MIN(cgccpf_incentivador) as cnpj,
                           MAX(nome_incentivador) as nome
                    FROM doacoes_salic
                    GROUP BY SUBSTRING(cgccpf_incentivador, 1, 8)
                    ORDER BY SUM(valor) DESC
                    LIMIT 50
                """)).fetchall()

        empresas = [{'cnpj': r.cnpj, 'nome': r.nome or 'Sem nome cadastrado'} for r in rows]
        return jsonify({'success': True, 'empresas': empresas})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/mercado/ranking', methods=['GET'])
def mercado_ranking():
    """Ranking de incentivadores com colunas anuais 2021-2025."""
    if not db_engine:
        return jsonify({'success': False, 'error': 'DB offline'}), 503

    try:
        limit = int(request.args.get('limit', 50))
        offset = int(request.args.get('offset', 0))
        where_str, bind = build_mercado_where_clause(request.args, prefix='ds.')
        bind['limit'] = limit
        bind['offset'] = offset

        with db_engine.connect() as conn:
            # Ranking agrupado pelo CNPJ Raiz (Matriz e Filiais unidas)
            rows = conn.execute(text(f"""
                SELECT
                    MIN(ds.cgccpf_incentivador) as cnpj,
                    MAX(ds.nome_incentivador) as nome,
                    COUNT(DISTINCT ds.cgccpf_incentivador) as qtd_filiais,
                    COALESCE(SUM(ds.valor), 0) as volume_total,
                    COUNT(DISTINCT ds.pronac) as num_projetos,
                    COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM ds.data_recibo) = 2021 THEN ds.valor ELSE 0 END), 0) as v2021,
                    COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM ds.data_recibo) = 2022 THEN ds.valor ELSE 0 END), 0) as v2022,
                    COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM ds.data_recibo) = 2023 THEN ds.valor ELSE 0 END), 0) as v2023,
                    COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM ds.data_recibo) = 2024 THEN ds.valor ELSE 0 END), 0) as v2024,
                    COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM ds.data_recibo) = 2025 THEN ds.valor ELSE 0 END), 0) as v2025
                FROM doacoes_salic ds
                {where_str}
                GROUP BY SUBSTRING(ds.cgccpf_incentivador, 1, 8)
                ORDER BY volume_total DESC
                LIMIT :limit OFFSET :offset
            """), bind).fetchall()

            total_count = conn.execute(text(f"SELECT COUNT(DISTINCT SUBSTRING(ds.cgccpf_incentivador, 1, 8)) FROM doacoes_salic ds {where_str}"), bind).scalar()

        ranking = []
        for i, r in enumerate(rows):
            ranking.append({
                'posicao': offset + i + 1,
                'cnpj': r.cnpj,
                'nome': r.nome or 'Sem nome cadastrado',
                'qtd_filiais': r.qtd_filiais,
                'volume': float(r.volume_total),
                'num_projetos': r.num_projetos,
                'v2021': float(r.v2021),
                'v2022': float(r.v2022),
                'v2023': float(r.v2023),
                'v2024': float(r.v2024),
                'v2025': float(r.v2025),
            })

        return jsonify({
            'success': True,
            'ranking': ranking,
            'total': total_count,
            'limit': limit,
            'offset': offset
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/mercado/distribuicao', methods=['GET'])
def mercado_distribuicao():
    """Dados agregados para gráficos consolidados (histórico, UF, segmento)."""
    if not db_engine:
        return jsonify({'success': False, 'error': 'DB offline'}), 503

    try:
        with db_engine.connect() as conn:
            historico = conn.execute(text("""
                SELECT
                    EXTRACT(YEAR FROM data_recibo)::int as ano,
                    COALESCE(SUM(valor), 0) as total
                FROM doacoes_salic
                WHERE data_recibo IS NOT NULL
                GROUP BY ano
                ORDER BY ano
            """)).fetchall()

            por_uf = conn.execute(text("""
                SELECT
                    uf_projeto as uf,
                    COALESCE(SUM(total_doado), 0) as total,
                    COUNT(DISTINCT cgccpf_incentivador) as num_incentivadores,
                    COUNT(DISTINCT pronac) as num_projetos
                FROM captacoes_projeto
                WHERE uf_projeto IS NOT NULL AND uf_projeto != ''
                GROUP BY uf_projeto
                ORDER BY total DESC
            """)).fetchall()

            por_segmento = conn.execute(text("""
                SELECT
                    segmento_projeto as segmento,
                    COALESCE(SUM(total_doado), 0) as total,
                    COUNT(DISTINCT pronac) as num_projetos
                FROM captacoes_projeto
                WHERE segmento_projeto IS NOT NULL AND segmento_projeto != ''
                GROUP BY segmento_projeto
                ORDER BY total DESC
            """)).fetchall()

        return jsonify({
            'success': True,
            'historico': {str(r.ano): float(r.total) for r in historico},
            'por_uf': [
                {'uf': r.uf, 'total': float(r.total), 'incentivadores': r.num_incentivadores, 'projetos': r.num_projetos}
                for r in por_uf
            ],
            'por_segmento': [
                {'segmento': r.segmento, 'total': float(r.total), 'projetos': r.num_projetos}
                for r in por_segmento
            ]
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


if __name__ == '__main__':
    app.run(debug=True, port=5000)
