document.addEventListener('DOMContentLoaded', () => {

    // ===== VIEWS =====
    const viewMercado = document.getElementById('view-mercado');
    const viewDossie = document.getElementById('view-dossie');
    const btnVoltar = document.getElementById('btn-voltar-mercado');

    // ===== MERCADO DOM =====
    const filtroEmpresaInput = document.getElementById('filtro-empresa-input');
    const filtroEmpresaCnpj = document.getElementById('filtro-empresa-cnpj');
    const filtroEmpresaResults = document.getElementById('filtro-empresa-results');
    const filtroEmpresaArrow = document.getElementById('filtro-empresa-arrow');
    const filtroAno = document.getElementById('filtro-ano');
    const btnLimparFiltros = document.getElementById('btn-limpar-filtros');
    const rankingTbody = document.getElementById('ranking-tbody');
    const rankingCount = document.getElementById('ranking-count');
    const btnLoadMore = document.getElementById('btn-load-more');

    // ===== DOSSIÊ DOM =====
    const dashboard = document.getElementById('company-dashboard');
    const companyLoading = document.getElementById('company-loading');
    const headerName = document.getElementById('header-company-name');
    const headerCnpj = document.getElementById('header-company-cnpj');
    const headerRankingBadge = document.getElementById('header-ranking-badge');

    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabPanes = document.querySelectorAll('.tab-pane');

    let currentCompany = null;
    let currentRankingPosition = null;
    let chartInstance = null;
    let sazonalidadeChartInstance = null;
    let segmentacaoChartInstance = null;
    let currentSazData = null;
    let currentSazYear = 'consolidado';
    let availableSazYears = [];

    let currentSegData = null;
    let currentSegYear = 'consolidado';
    let availableSegYears = [];

    let sazonalidadeEsporteChartInstance = null;
    let currentSazEspData = null;
    let currentSazEspYear = 'consolidado';
    let availableSazEspYears = [];

    // --- GEO MAP VARIABLES ---
    let currentLocalidadeData = null;
    let currentLocalidadeYear = 'consolidado';
    let availableLocalidadeYears = [];
    const mapUFNames = {
        '11': 'Rondônia', '12': 'Acre', '13': 'Amazonas', '14': 'Roraima', '15': 'Pará', '16': 'Amapá', '17': 'Tocantins',
        '21': 'Maranhão', '22': 'Piauí', '23': 'Ceará', '24': 'Rio Grande do Norte', '25': 'Paraíba', '26': 'Pernambuco', '27': 'Alagoas', '28': 'Sergipe', '29': 'Bahia',
        '31': 'Minas Gerais', '32': 'Espírito Santo', '33': 'Rio de Janeiro', '35': 'São Paulo',
        '41': 'Paraná', '42': 'Santa Catarina', '43': 'Rio Grande do Sul',
        '50': 'Mato Grosso do Sul', '51': 'Mato Grosso', '52': 'Goiás', '53': 'Distrito Federal'
    };
    const mapUFsReverse = {
        'RO': '11', 'AC': '12', 'AM': '13', 'RR': '14', 'PA': '15', 'AP': '16', 'TO': '17',
        'MA': '21', 'PI': '22', 'CE': '23', 'RN': '24', 'PB': '25', 'PE': '26', 'AL': '27', 'SE': '28', 'BA': '29',
        'MG': '31', 'ES': '32', 'RJ': '33', 'SP': '35',
        'PR': '41', 'SC': '42', 'RS': '43',
        'MS': '50', 'MT': '51', 'GO': '52', 'DF': '53'
    };
    let isMapLoaded = false;

    // Mercado Chart instances
    let mercadoHistoricoChart = null;
    let mercadoSegmentoChart = null;

    // Ranking pagination
    let rankingOffset = 0;
    const RANKING_LIMIT = 50;

    // ===== INICIALIZAÇÃO =====
    loadMercadoData();
    setupTabs();
    initMap();
    setupMercadoFilters();
    setupVoltarButton();

    // ===== VIEW SWITCHING =====
    function showMercado() {
        viewMercado.className = 'view-active';
        viewDossie.className = 'view-hidden';
        window.scrollTo(0, 0);
    }

    function showDossie(cnpj, name, posicao) {
        viewMercado.className = 'view-hidden';
        viewDossie.className = 'view-active';
        window.scrollTo(0, 0);

        currentRankingPosition = posicao;
        companyLoading.classList.remove('hidden');
        dashboard.classList.add('hidden');

        const company = { cnpj: cnpj, name: name || 'Empresa' };
        loadCompanyData(company);
    }

    function setupVoltarButton() {
        btnVoltar.addEventListener('click', () => {
            showMercado();
        });
        
        const bcHome = document.getElementById('bc-home');
        if (bcHome) {
            bcHome.addEventListener('click', () => {
                showMercado();
            });
        }
    }

    // ===== MERCADO: CARREGAR DADOS =====
    async function loadMercadoData() {
        try {
            const params = new URLSearchParams();
            if (filtroEmpresaCnpj.value) params.set('cnpj', filtroEmpresaCnpj.value);
            if (filtroAno.value) params.set('ano', filtroAno.value);
            const qs = params.toString() ? '?' + params.toString() : '';

            // Fetch resumo + ranking em paralelo
            const [resumoRes, rankingRes] = await Promise.all([
                fetch('/api/mercado/resumo' + qs),
                fetch('/api/mercado/ranking' + qs + (qs ? '&' : '?') + `limit=${RANKING_LIMIT}&offset=0`)
            ]);
            const resumo = await resumoRes.json();
            const ranking = await rankingRes.json();

            if (resumo.success) {
                document.getElementById('mercado-total-incentivadores').textContent = resumo.total_incentivadores.toLocaleString('pt-BR');
                document.getElementById('mercado-total-projetos').textContent = resumo.total_projetos.toLocaleString('pt-BR');
                document.getElementById('mercado-volume-total').textContent = formataMoeda(resumo.volume_total);

                // Populate filter dropdowns (apenas na primeira carga)
                if (!filtroEmpresaCnpj.value && !filtroAno.value && resumo.filtros) {
                    populateFilterDropdowns(resumo.filtros);
                }
            }

            if (ranking.success) {
                rankingOffset = 0;
                renderRanking(ranking.ranking, false);
                rankingCount.textContent = `${ranking.total.toLocaleString('pt-BR')} incentivadores`;

                if (ranking.ranking.length >= RANKING_LIMIT) {
                    document.getElementById('ranking-load-more').style.display = 'block';
                } else {
                    document.getElementById('ranking-load-more').style.display = 'none';
                }
            }

            // Carregar distribuição para gráficos do mercado
            loadMercadoDistribuicao();

        } catch (err) {
            console.error('Erro ao carregar dados do mercado:', err);
            document.getElementById('mercado-total-incentivadores').textContent = 'Erro';
            document.getElementById('mercado-total-projetos').textContent = 'Erro';
            document.getElementById('mercado-volume-total').textContent = 'Erro';
        }
    }

    async function loadMercadoDistribuicao() {
        try {
            const res = await fetch('/api/mercado/distribuicao');
            const data = await res.json();
            if (!data.success) return;

            // Gráfico de Evolução Anual
            const anos = Object.keys(data.historico).sort();
            const valores = anos.map(a => data.historico[a]);

            if (mercadoHistoricoChart) mercadoHistoricoChart.destroy();
            const ctxHist = document.getElementById('mercado-historico-chart');
            if (ctxHist) {
                mercadoHistoricoChart = new Chart(ctxHist, {
                    type: 'line',
                    data: {
                        labels: anos,
                        datasets: [{
                            label: 'Volume Incentivado (R$)',
                            data: valores,
                            borderColor: '#3b82f6',
                            backgroundColor: 'rgba(59, 130, 246, 0.1)',
                            fill: true,
                            tension: 0.4,
                            pointRadius: 5,
                            pointBackgroundColor: '#3b82f6'
                        }]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: {
                            tooltip: {
                                callbacks: {
                                    label: (ctx) => 'R$ ' + ctx.parsed.y.toLocaleString('pt-BR', { minimumFractionDigits: 2 })
                                }
                            }
                        },
                        scales: {
                            y: {
                                ticks: { callback: v => 'R$ ' + (v / 1e6).toFixed(0) + 'M', color: '#94a3b8' },
                                grid: { color: 'rgba(255,255,255,0.05)' }
                            },
                            x: { ticks: { color: '#94a3b8' }, grid: { display: false } }
                        }
                    }
                });
            }

            // Gráfico de Segmento (Doughnut)
            if (mercadoSegmentoChart) mercadoSegmentoChart.destroy();
            const ctxSeg = document.getElementById('mercado-segmento-chart');
            if (ctxSeg && data.por_segmento.length > 0) {
                const top5 = data.por_segmento.slice(0, 8);
                const segLabels = top5.map(s => s.segmento);
                const segValues = top5.map(s => s.total);
                const segColors = ['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#64748b'];

                mercadoSegmentoChart = new Chart(ctxSeg, {
                    type: 'doughnut',
                    data: {
                        labels: segLabels,
                        datasets: [{ data: segValues, backgroundColor: segColors }]
                    },
                    options: {
                        responsive: true, maintainAspectRatio: false,
                        plugins: {
                            tooltip: {
                                callbacks: {
                                    label: (ctx) => ctx.label + ': R$ ' + ctx.parsed.toLocaleString('pt-BR', { minimumFractionDigits: 0 })
                                }
                            }
                        }
                    }
                });
            }

            // Preencher mapa de UFs do mercado + ranking
            renderMercadoUFMap(data.por_uf);

        } catch (err) {
            console.error('Erro ao carregar distribuição:', err);
        }
    }

    function renderMercadoUFMap(porUf) {
        // Preencher ranking de UFs lateral
        const container = document.getElementById('mercado-uf-ranking');
        if (!container || !porUf.length) return;

        const maxVal = porUf[0].total;
        let html = '';
        porUf.forEach((item, i) => {
            const pct = maxVal > 0 ? (item.total / maxVal * 100) : 0;
            html += `
                <div class="map-rank-item">
                    <div class="map-rank-header">
                        <span><strong>${i + 1}.</strong> ${item.uf} — ${item.incentivadores} incentivadores</span>
                        <span style="color: var(--accent-success); font-weight: 600;">${formataMoeda(item.total)}</span>
                    </div>
                    <div class="map-rank-bar-bg">
                        <div class="map-rank-bar-fill" style="width: ${pct}%"></div>
                    </div>
                </div>`;
        });
        container.innerHTML = html;

        // Colorir o mapa SVG se existir
        const mapContainer = document.getElementById('mapa-brasil-mercado');
        if (mapContainer) {
            // Carregar SVG do mapa para o mercado (clone simples)
            const mapaSrc = document.getElementById('mapa-brasil');
            if (mapaSrc && mapaSrc.querySelector('svg')) {
                // Já temos SVG no dossiê, clonar para mercado
                if (!mapContainer.querySelector('svg')) {
                    mapContainer.innerHTML = '';
                    const svgClone = mapaSrc.querySelector('svg').cloneNode(true);
                    mapContainer.appendChild(svgClone);
                }
                // Colorir
                const ufData = {};
                porUf.forEach(u => { ufData[u.uf] = u.total; });
                const ufMax = Math.max(...porUf.map(u => u.total));
                const paths = mapContainer.querySelectorAll('path');
                paths.forEach(path => {
                    const id = path.getAttribute('id') || '';
                    // Buscar UF reversa
                    const ufCode = Object.entries(mapUFsReverse).find(([k, v]) => v === id);
                    const sigla = ufCode ? ufCode[0] : '';
                    const val = ufData[sigla] || 0;
                    if (val > 0 && ufMax > 0) {
                        const intensity = Math.max(0.15, val / ufMax);
                        path.style.fill = `rgba(16, 185, 129, ${intensity})`;
                    } else {
                        path.style.fill = 'rgba(255, 255, 255, 0.03)';
                    }
                });
            }
        }
    }

    // ===== RANKING RENDERING =====
    function renderRanking(items, append) {
        if (!append) rankingTbody.innerHTML = '';

        if (!items || items.length === 0) {
            rankingTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:40px; color:var(--text-secondary);">Nenhum dado encontrado para os filtros selecionados.</td></tr>`;
            return;
        }

        items.forEach(item => {
            const row = document.createElement('tr');
            row.setAttribute('data-cnpj', item.cnpj);
            row.setAttribute('data-name', item.nome);
            row.setAttribute('data-posicao', item.posicao);
            let filialBadge = '';
            if (item.qtd_filiais && item.qtd_filiais > 1) {
                filialBadge = `<span class="ranking-badge" style="margin-left:8px;" title="${item.qtd_filiais} filiais agrupadas neste grupo">${item.qtd_filiais} filiais</span>`;
            }

            row.innerHTML = `
                <td class="ranking-posicao">${item.posicao}</td>
                <td class="ranking-nome">
                    <div style="font-weight:600; font-size:0.95rem; display:flex; align-items:center;">${item.nome} ${filialBadge}</div>
                    <div style="font-size:0.8rem; color:var(--text-secondary);">CNPJ: ${formatCNPJ(item.cnpj)}</div>
                </td>
                <td style="text-align:center;">${item.num_projetos}</td>
                <td>${item.v2021 > 0 ? formataMoeda(item.v2021) : '-'}</td>
                <td>${item.v2022 > 0 ? formataMoeda(item.v2022) : '-'}</td>
                <td>${item.v2023 > 0 ? formataMoeda(item.v2023) : '-'}</td>
                <td>${item.v2024 > 0 ? formataMoeda(item.v2024) : '-'}</td>
                <td>${item.v2025 > 0 ? formataMoeda(item.v2025) : '-'}</td>
                <td class="ranking-volume" style="font-weight:700;">${formataMoeda(item.volume)}</td>
            `;
            row.addEventListener('click', () => {
                showDossie(item.cnpj, item.nome, item.posicao);
            });
            rankingTbody.appendChild(row);
        });
    }

    // ===== LOAD MORE =====
    if (btnLoadMore) {
        btnLoadMore.addEventListener('click', async () => {
            rankingOffset += RANKING_LIMIT;
            const params = new URLSearchParams();
            if (filtroEmpresaCnpj.value) params.set('cnpj', filtroEmpresaCnpj.value);
            if (filtroAno.value) params.set('ano', filtroAno.value);
            params.set('limit', RANKING_LIMIT);
            params.set('offset', rankingOffset);

            try {
                const res = await fetch('/api/mercado/ranking?' + params.toString());
                const data = await res.json();
                if (data.success) {
                    renderRanking(data.ranking, true);
                    if (data.ranking.length < RANKING_LIMIT) {
                        document.getElementById('ranking-load-more').style.display = 'none';
                    }
                }
            } catch (err) {
                console.error('Erro ao carregar mais:', err);
            }
        });
    }

    // ===== FILTROS =====
    function populateFilterDropdowns(filtros) {
        filtros.anos.forEach(a => {
            const opt = document.createElement('option');
            opt.value = a; opt.textContent = a;
            filtroAno.appendChild(opt);
        });
    }

    let searchEmpresaDebounce;
    function setupMercadoFilters() {
        filtroAno.addEventListener('change', () => { loadMercadoData(); });

        btnLimparFiltros.addEventListener('click', () => {
            filtroEmpresaCnpj.value = '';
            filtroEmpresaInput.value = '';
            filtroAno.value = '';
            loadMercadoData();
        });

        // Searchable Select para Empresa
        filtroEmpresaInput.addEventListener('focus', () => {
            if (filtroEmpresaInput.value.length === 0) fetchEmpresasOptions('');
        });

        filtroEmpresaArrow.addEventListener('click', () => {
            fetchEmpresasOptions(filtroEmpresaInput.value.trim());
            filtroEmpresaInput.focus();
        });

        filtroEmpresaInput.addEventListener('input', (e) => {
            clearTimeout(searchEmpresaDebounce);
            const query = e.target.value.trim();

            // Se o usuário apagou o texto, limpar o CNPJ oculto
            if (query.length === 0) {
                filtroEmpresaCnpj.value = '';
                fetchEmpresasOptions(''); // Mostrar default top 50
                // NÃO recarrega o mercado ainda pra não pesar, usuário pode estar só limpando pra buscar outra.
                return;
            }

            searchEmpresaDebounce = setTimeout(() => {
                fetchEmpresasOptions(query);
            }, 300);
        });

        // Adicionar suporte a tecla Enter para seleção rápida
        filtroEmpresaInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                // Tenta pegar o primeiro item autocomplete se estiver visível
                if (!filtroEmpresaResults.classList.contains('hidden')) {
                    const firstItem = filtroEmpresaResults.querySelector('.autocomplete-item');
                    if (firstItem) {
                        firstItem.click();
                    }
                }
            }
        });

        // Fechar dropdown de empresa ao clicar fora
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.filtro-group')) {
                filtroEmpresaResults.classList.add('hidden');
            }
        });
    }

    async function fetchEmpresasOptions(query) {
        filtroEmpresaResults.classList.remove('hidden');
        filtroEmpresaResults.innerHTML = '<div class="autocomplete-loading"><i class="bx bx-loader-alt bx-spin"></i> Buscando empresas...</div>';

        try {
            const res = await fetch(`/api/mercado/empresas?q=${encodeURIComponent(query)}`);
            const data = await res.json();

            if (data.success && data.empresas.length > 0) {
                let html = '';
                data.empresas.forEach(emp => {
                    html += `<div class="autocomplete-item" data-cnpj="${emp.cnpj}">
                        <span class="autocomplete-title">${emp.nome}</span>
                        <span class="autocomplete-meta">CNPJ: ${formatCNPJ(emp.cnpj)}</span>
                    </div>`;
                });
                filtroEmpresaResults.innerHTML = html;

                filtroEmpresaResults.querySelectorAll('.autocomplete-item').forEach(el => {
                    el.addEventListener('click', () => {
                        const cnpj = el.dataset.cnpj;
                        const nome = el.querySelector('.autocomplete-title').textContent;
                        
                        filtroEmpresaCnpj.value = cnpj;
                        filtroEmpresaInput.value = nome;
                        filtroEmpresaResults.classList.add('hidden');
                        
                        // Abre o dossiê da empresa diretamente ao invés de apenas filtrar o ranking
                        showDossie(cnpj, nome, null);
                    });
                });
            } else {
                filtroEmpresaResults.innerHTML = '<div class="autocomplete-loading">Nenhuma empresa encontrada.</div>';
            }
        } catch (err) {
            filtroEmpresaResults.innerHTML = '<div class="autocomplete-loading">Erro ao carregar opções.</div>';
        }
    }


    async function fetchCompanies() { /* No longer needed - sidebar removed */ }

    function showEmptyState() {
        dashboard.classList.add('hidden');
        companyLoading.classList.add('hidden');
    }

    function showDashboard() {
        companyLoading.classList.add('hidden');
        dashboard.classList.remove('hidden');
    }

    function showLoadingState() {
        dashboard.classList.add('hidden');
        companyLoading.classList.remove('hidden');
    }

    function formatCNPJ(cnpj) {
        if (!cnpj) return '';
        const clean = cnpj.replace(/\D/g, '');
        if (clean.length === 14) {
            return clean.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
        }
        return cnpj;
    }

    function formataMoeda(valor) {
        return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor);
    }

    function setupTabs() {
        tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                tabBtns.forEach(b => b.classList.remove('active'));
                tabPanes.forEach(p => p.classList.add('hidden'));

                btn.classList.add('active');

                // Mapeamento corrigido dos Targets baseado na Reordenação Fase 35
                const targetId = btn.getAttribute('data-target');
                if (targetId) {
                    const targetEl = document.getElementById(targetId);
                    if (targetEl) {
                        targetEl.classList.remove('hidden');
                        // Atualiza as instâncias dos gráficos que por ventura estavam em containeres ocultos.
                        window.dispatchEvent(new Event('resize'));
                    }
                }
            });
        });
    }

    // Navegação de Sazonalidade
    document.getElementById('saz-prev').addEventListener('click', () => {
        if (!availableSazYears.length) return;
        let idx = availableSazYears.indexOf(currentSazYear);
        if (idx > 0) {
            currentSazYear = availableSazYears[idx - 1];
            updateSazonalidadeUI();
        }
    });

    document.getElementById('saz-next').addEventListener('click', () => {
        if (!availableSazYears.length) return;
        let idx = availableSazYears.indexOf(currentSazYear);
        if (idx < availableSazYears.length - 1) {
            currentSazYear = availableSazYears[idx + 1];
            updateSazonalidadeUI();
        }
    });

    // Navegação de Sazonalidade (Esporte)
    if (document.getElementById('saz-esp-prev')) {
        document.getElementById('saz-esp-prev').addEventListener('click', () => {
            if (!availableSazEspYears.length) return;
            let idx = availableSazEspYears.indexOf(currentSazEspYear);
            if (idx > 0) {
                currentSazEspYear = availableSazEspYears[idx - 1];
                updateSazonalidadeEsporteUI();
            }
        });

        document.getElementById('saz-esp-next').addEventListener('click', () => {
            if (!availableSazEspYears.length) return;
            let idx = availableSazEspYears.indexOf(currentSazEspYear);
            if (idx < availableSazEspYears.length - 1) {
                currentSazEspYear = availableSazEspYears[idx + 1];
                updateSazonalidadeEsporteUI();
            }
        });
    }

    // Função para renderizar UI de Sazonalidade
    function updateSazonalidadeUI() {
        if (!currentSazData) return;
        const labelEl = document.getElementById('saz-year-label');
        if (currentSazYear === 'consolidado') {
            labelEl.textContent = 'Consolidado (5 anos)';
        } else {
            labelEl.textContent = `Apenas ${currentSazYear}`;
        }

        const meses = { '01': 'Jan', '02': 'Fev', '03': 'Mar', '04': 'Abr', '05': 'Mai', '06': 'Jun', '07': 'Jul', '08': 'Ago', '09': 'Set', '10': 'Out', '11': 'Nov', '12': 'Dez' };
        const orderedMonths = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
        const yearData = currentSazData[currentSazYear] || {};

        const labels = orderedMonths.map(m => meses[m]);
        const values = orderedMonths.map(m => yearData[m] || 0);

        renderSazonalidade(labels, values);
    }

    // Navegação de Segmentação
    document.getElementById('seg-prev').addEventListener('click', () => {
        if (!availableSegYears.length) return;
        let idx = availableSegYears.indexOf(currentSegYear);
        if (idx > 0) {
            currentSegYear = availableSegYears[idx - 1];
            updateSegmentacaoUI();
        }
    });

    document.getElementById('seg-next').addEventListener('click', () => {
        if (!availableSegYears.length) return;
        let idx = availableSegYears.indexOf(currentSegYear);
        if (idx < availableSegYears.length - 1) {
            currentSegYear = availableSegYears[idx + 1];
            updateSegmentacaoUI();
        }
    });

    // Função para renderizar UI de Segmentação
    function updateSegmentacaoUI() {
        if (!currentSegData) return;
        const labelEl = document.getElementById('seg-year-label');
        if (currentSegYear === 'consolidado') {
            labelEl.textContent = 'Consolidado';
        } else {
            labelEl.textContent = `Apenas ${currentSegYear}`;
        }

        const yearData = currentSegData[currentSegYear] || {};
        const labels = Object.keys(yearData);
        const values = Object.values(yearData);

        renderSegmentacao(labels, values);
    }

    // ==========================================
    // ==========================================

    async function loadCompanyData(company) {
        currentCompany = company;
        showLoadingState();

        headerName.textContent = company.name;
        headerCnpj.textContent = `CNPJ: ${formatCNPJ(company.cnpj)}`;

        const bcCompanyName = document.getElementById('bc-company');
        if (bcCompanyName) {
            bcCompanyName.textContent = company.name || 'Empresa';
        }

        // Mostrar ranking badge se veio do ranking
        if (currentRankingPosition) {
            headerRankingBadge.textContent = `#${currentRankingPosition} no Ranking`;
            headerRankingBadge.style.display = 'inline-block';
        } else {
            headerRankingBadge.style.display = 'none';
        }

        // Reseta interface
        document.getElementById('stat-total-rouanet').innerHTML = '<i class="bx bx-loader-alt bx-spin"></i>';
        document.getElementById('stat-total-esporte').innerHTML = '<i class="bx bx-loader-alt bx-spin"></i>';
        document.getElementById('stat-total-global').innerHTML = '<i class="bx bx-loader-alt bx-spin"></i>';
        document.getElementById('stat-qtd-cultura').textContent = '...';
        document.getElementById('stat-qtd-esporte').textContent = '...';
        document.getElementById('tbody-misto').innerHTML = '';
        const projLoading = document.getElementById('projetos-loading');
        projLoading.style.display = 'none'; // Substituido pelo skeleton

        // Chama rotas do Backend Flask
        fetchSalicData(company);
    }

    async function fetchSalicData(company) {
        try {
            const res = await fetch(`/api/salic/${company.cnpj}`);
            const data = await res.json();

            showDashboard();

            const projLoading = document.getElementById('projetos-loading');
            const tbodyMisto = document.getElementById('tbody-misto');

            if (data.success && (data.projetos && data.projetos.length > 0 || (data.esporte && data.esporte.projetos && data.esporte.projetos.length > 0))) {
                // SOMA DOS VALORES GLOBAIS (Cultura + Esporte)
                let esporteTotal = 0;
                let projetosEsporte = [];
                let temCultura = data.projetos && data.projetos.length > 0;
                let temEsporte = data.esporte && data.esporte.projetos && data.esporte.projetos.length > 0;

                if (data.esporte && data.esporte.total) {
                    esporteTotal = data.esporte.total;
                }
                if (temEsporte) {
                    projetosEsporte = data.esporte.projetos;
                }

                // Header Dinâmico (Badges)
                const badgesContainer = document.getElementById('company-badges');
                badgesContainer.innerHTML = '';
                if (temCultura) badgesContainer.innerHTML += `<span class="badge" style="background-color: var(--accent-primary); color: white; font-size: 0.70rem;">Lei Rouanet</span>`;
                if (temEsporte) badgesContainer.innerHTML += `<span class="badge" style="background-color: var(--accent-success); color: white; font-size: 0.70rem;">Lei de Esportes</span>`;
                
                // Badge de Grupo Empresarial (Modal Filiais)
                if (data.unidades_pagadoras && data.unidades_pagadoras.length > 1) {
                    const badgeGrupo = document.createElement('span');
                    badgeGrupo.className = 'badge';
                    badgeGrupo.style.cssText = 'background-color: #64748b; color: white; font-size: 0.70rem; cursor: pointer; display: flex; align-items: center; gap: 4px; border: 1px solid rgba(255,255,255,0.2); transition: all 0.2s ease;';
                    badgeGrupo.innerHTML = `<i class='bx bx-sitemap'></i> Grupo Empresarial (${data.unidades_pagadoras.length} Filiais)`;
                    badgeGrupo.title = "Clique para ver a composição dos CNPJs deste grupo";
                    
                    // Efeito de Hover no Badge via JS
                    badgeGrupo.onmouseover = () => { badgeGrupo.style.backgroundColor = '#475569'; badgeGrupo.style.transform = 'scale(1.05)'; };
                    badgeGrupo.onmouseout = () => { badgeGrupo.style.backgroundColor = '#64748b'; badgeGrupo.style.transform = 'scale(1)'; };
                    
                    badgeGrupo.addEventListener('click', () => {
                        abrirModalUnidades();
                    });
                    
                    badgesContainer.appendChild(badgeGrupo);
                }

                // 3 Top Cards Financeiros
                document.getElementById('stat-total-rouanet').textContent = temCultura ? formataMoeda(data.total) : 'R$ 0,00';
                document.getElementById('stat-total-esporte').textContent = temEsporte ? formataMoeda(esporteTotal) : 'R$ 0,00';
                document.getElementById('stat-total-global').textContent = formataMoeda((data.total || 0) + esporteTotal);

                // Grid Secundário Analítico (Quantidade de Projetos Separados)
                document.getElementById('stat-qtd-cultura').textContent = `${data.projetos ? data.projetos.length : 0}`;
                document.getElementById('stat-qtd-esporte').textContent = `${projetosEsporte.length}`;

                // Gráfico Perfil do Patrocinador (Visão Geral - Doughnut)
                const ctxProfile = document.getElementById('sponsorProfileChart');
                const emptyProfile = document.getElementById('sponsor-profile-empty');
                if (ctxProfile && emptyProfile) {
                    let totalCult = data.total || 0;
                    let totalEsp = esporteTotal || 0;
                    
                    if (totalCult === 0 && totalEsp === 0) {
                        ctxProfile.style.display = 'none';
                        emptyProfile.style.display = 'block';
                    } else {
                        ctxProfile.style.display = 'block';
                        emptyProfile.style.display = 'none';
                        
                        if (window.sponsorProfileChartInstance) {
                            window.sponsorProfileChartInstance.destroy();
                        }
                        
                        window.sponsorProfileChartInstance = new Chart(ctxProfile, {
                            type: 'doughnut',
                            data: {
                                labels: ['Lei Rouanet', 'Lei de Esportes'],
                                datasets: [{
                                    data: [totalCult, totalEsp],
                                    backgroundColor: ['#3b82f6', '#10b981'],
                                    borderColor: 'transparent',
                                    borderWidth: 2,
                                    hoverOffset: 4
                                }]
                            },
                            options: {
                                responsive: true,
                                maintainAspectRatio: false,
                                cutout: '75%',
                                plugins: {
                                    legend: { 
                                        position: 'right', 
                                        labels: { color: '#94a3b8', font: {family: "'Inter', sans-serif"} } 
                                    },
                                    tooltip: {
                                        backgroundColor: 'rgba(15, 23, 42, 0.95)',
                                        titleColor: '#fff',
                                        bodyColor: '#fff',
                                        borderColor: 'rgba(255,255,255,0.1)',
                                        borderWidth: 1,
                                        callbacks: {
                                            label: function(context) { 
                                                const value = context.raw || 0;
                                                return ' ' + formataMoeda(value); 
                                            }
                                        }
                                    }
                                }
                            }
                        });
                    }
                }

                projLoading.style.display = 'none';

                // ==========================
                // UNIDADES PAGADORAS (Filiais) - Modal
                // ==========================
                const tbodyUnidades = document.getElementById('unidades-pagadoras-tbody');

                if (data.unidades_pagadoras && data.unidades_pagadoras.length > 1) {
                    let htmlUnidades = '';
                    data.unidades_pagadoras.forEach(u => {
                        htmlUnidades += `
                            <tr>
                                <td class="font-mono">${formatCNPJ(u.cnpj)}</td>
                                <td>${u.nome || 'N/A'}</td>
                                <td class="font-mono" style="text-align: right; font-weight: 600;">${formataMoeda(u.valor)}</td>
                            </tr>
                        `;
                    });
                    if (tbodyUnidades) tbodyUnidades.innerHTML = htmlUnidades;
                } else {
                    if (tbodyUnidades) tbodyUnidades.innerHTML = '';
                }

                // UNIFICAÇÃO DA TABELA (Listagem Mista)
                let misto = [];

                if (temCultura) {
                    data.projetos.forEach(p => {
                        misto.push({
                            lei: 'cultura',
                            nome: p.nome,
                            ano: p.ano,
                            segmento_tipo: p.segmento,
                            pronac: p.pronac,
                            url_projeto: p.url_projeto,
                            valor: p.valor
                        });
                    });
                }

                if (temEsporte) {
                    projetosEsporte.forEach(p => {
                        misto.push({
                            lei: 'esporte',
                            nome: p.project_name,
                            ano: p.last_date ? p.last_date.substring(0, 4) : 'N/A',
                            segmento_tipo: p.segmento_esporte || 'N/A',
                            pronac: null,
                            url_projeto: null,
                            valor: p.total_brl
                        });
                    });
                }

                // Ordena todos pelo maior valor aportado
                misto.sort((a, b) => b.valor - a.valor);

                // Deduplicar projetos culturais pelo PRONAC+ano (múltiplos recibos = mesma doação)
                let mistoDedup = [];
                let seenKeys = {};
                misto.forEach(p => {
                    if (p.lei === 'cultura' && p.pronac) {
                        const key = `${p.pronac}_${p.ano}`;
                        if (seenKeys[key] !== undefined) {
                            mistoDedup[seenKeys[key]].valor += p.valor;
                        } else {
                            seenKeys[key] = mistoDedup.length;
                            mistoDedup.push({ ...p });
                        }
                    } else {
                        mistoDedup.push({ ...p });
                    }
                });

                // Re-ordenar após deduplicação: Ano decrescente, depois valor decrescente
                mistoDedup.sort((a, b) => {
                    const anoA = parseInt(a.ano) || 0;
                    const anoB = parseInt(b.ano) || 0;
                    if (anoB !== anoA) return anoB - anoA;
                    return b.valor - a.valor;
                });

                // Pega os Top 50 conjuntos
                const tbodyMisto = document.getElementById('tbody-misto');
                let htmlMisto = '';

                if (mistoDedup.length === 0) {
                    htmlMisto = `<tr><td colspan="6" style="text-align:center; color: var(--text-secondary);">Nenhum projeto encontrado.</td></tr>`;
                } else {
                    mistoDedup.forEach(p => {
                        let badgeLei = p.lei === 'cultura'
                            ? `<span class="badge" style="background-color: var(--accent-primary); color: white; display:block; text-align:center; padding:0.3rem;">Rouanet</span>`
                            : `<span class="badge" style="background-color: var(--accent-success); color: white; display:block; text-align:center; padding:0.3rem;">Esporte</span>`;

                        let linkGoogle = `https://www.google.com/search?q=${encodeURIComponent('Projeto Esportivo "' + p.nome + '" lei de incentivo')}`;
                        let linkContent = p.lei === 'esporte' ? `<a href="${linkGoogle}" target="_blank" class="btn-icon-link" title="Buscar Na Web"><i class='bx bx-search'></i></a>` : '<span style="font-size: 0.8rem; color: var(--text-secondary);">N/A</span>';
                        if (p.lei === 'cultura' && p.pronac) {
                            const linkVersalic = `http://versalic.cultura.gov.br/#/projetos/${p.pronac}`;
                            linkContent = `<a href="${linkVersalic}" target="_blank" class="btn-icon-link" title="Ver Projeto"><i class='bx bx-link-external'></i></a>`;
                        } else if (p.lei === 'cultura' && p.url_projeto) {
                            linkContent = `<a href="${p.url_projeto}" target="_blank" class="btn-icon-link" title="Ver Projeto"><i class='bx bx-link-external'></i></a>`;
                        }

                        let extraBadgeInfo = p.lei === 'esporte' ? `<br><small style="color: grey;">Nº ${p.pronac || 'Sem ID'}</small>` : ''; // Se esporte puder ter numero ajeitar

                        htmlMisto += `
                            <tr class="row-projeto row-${p.lei}">
                                <td>${badgeLei}</td>
                                <td><strong>${p.nome}</strong></td>
                                <td>${p.ano}</td>
                                <td style="text-align: center;">${linkContent}</td>
                                <td class="font-mono" style="text-align: right; color: ${p.lei === 'esporte' ? 'var(--accent-success)' : 'var(--accent-primary)'}">${formataMoeda(p.valor)}</td>
                            </tr>
                        `;
                    });
                }
                tbodyMisto.innerHTML = htmlMisto;

                // Lógica de Filtros (Botoes de Toggle)
                const filterBtns = document.querySelectorAll('.filter-btn');
                filterBtns.forEach(btn => {
                    // Remove current listeners to avoid duplicates if called multiple times (though unlikely since we recreate container sometimes, here it's static)
                    btn.replaceWith(btn.cloneNode(true));
                });
                // Re-select after cloning
                document.querySelectorAll('.filter-btn').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
                        e.target.classList.add('active');

                        const filterType = e.target.getAttribute('data-filter');
                        document.querySelectorAll('.row-projeto').forEach(tr => {
                            if (filterType === 'all') {
                                tr.style.display = '';
                            } else {
                                if (tr.classList.contains(`row-${filterType}`)) {
                                    tr.style.display = '';
                                } else {
                                    tr.style.display = 'none';
                                }
                            }
                        });
                    });
                });

                // TRATAMENTO DA ROUANET (Oculta Gráficos se não houver dados Culturais)
                const chartsContainer = document.getElementById('rouanet-charts-container');
                const esporteChartsContainer = document.getElementById('esporte-charts-container');

                if (!temCultura) {
                    chartsContainer.style.display = 'none';
                } else {
                    chartsContainer.style.display = 'grid'; // Volta para o grid original CSS

                    // Gráfico real Histórico Multi-Lei
                    if (data.historico) {
                        const sortedYears = Object.keys(data.historico).sort();
                        const vlsCultura = sortedYears.map(y => data.historico[y]);
                        const vlsEsporte = sortedYears.map(y => data.esporte?.historico ? (data.esporte.historico[y] || 0) : 0);

                        renderChartMulti(sortedYears, vlsCultura, vlsEsporte, 'consolidado');

                        const chartBtns = document.querySelectorAll('.filter-chart-btn');
                        chartBtns.forEach(btn => {
                            btn.replaceWith(btn.cloneNode(true));
                        });

                        document.querySelectorAll('.filter-chart-btn').forEach(btn => {
                            btn.addEventListener('click', (e) => {
                                document.querySelectorAll('.filter-chart-btn').forEach(b => b.classList.remove('active'));
                                e.target.classList.add('active');
                                const mode = e.target.getAttribute('data-chart');
                                renderChartMulti(sortedYears, vlsCultura, vlsEsporte, mode);
                            });
                        });
                    }

                    // Gráficos Analíticos Módulo
                    if (data.sazonalidade) {
                        currentSazData = data.sazonalidade;
                        availableSazYears = Object.keys(data.sazonalidade).sort();
                        const ysOpts = availableSazYears.filter(y => y !== 'consolidado');
                        currentSazYear = ysOpts.length > 0 ? ysOpts[ysOpts.length - 1] : 'consolidado';
                        updateSazonalidadeUI();
                    }

                    if (data.segmentacao) {
                        const segmentLabels = Object.keys(data.segmentacao);
                        currentSegData = data.segmentacao;
                        availableSegYears = Object.keys(data.segmentacao).sort();
                        currentSegYear = 'consolidado';
                        updateSegmentacaoUI();
                    }
                }

                if (!temEsporte) {
                    esporteChartsContainer.style.display = 'none';
                } else {
                    esporteChartsContainer.style.display = 'grid';
                    if (data.esporte.segmentacao) {
                        const segLabels = Object.keys(data.esporte.segmentacao);
                        const segValues = Object.values(data.esporte.segmentacao);
                        renderTipoEsporteChart(segLabels, segValues);
                    }
                    if (data.esporte.sazonalidade) {
                        currentSazEspData = data.esporte.sazonalidade;
                        availableSazEspYears = Object.keys(data.esporte.sazonalidade).sort();
                        const ysEspOpts = availableSazEspYears.filter(y => y !== 'consolidado');
                        currentSazEspYear = ysEspOpts.length > 0 ? ysEspOpts[ysEspOpts.length - 1] : 'consolidado';
                        updateSazonalidadeEsporteUI();
                    }
                }

                // Disparo Paralelo: Buscar Clipping de Notícias
                // fetchCompanyNews(company.name); // Aba de Notícias removida temporariamente

                // ==========================
                // LÓGICA DE LOCALIDADE (MAPA) - APENAS ROUANET (Fase 34)
                // ==========================
                if (data.localidade) {
                    let locDataRouanet = {};
                    let baseYearsLoc = Object.keys(data.localidade);

                    baseYearsLoc.forEach(y => {
                        locDataRouanet[y] = {};
                        for (let [uf, valObj] of Object.entries(data.localidade[y])) {
                            let tUf = extractUF(uf);
                            if (!locDataRouanet[y][tUf]) {
                                locDataRouanet[y][tUf] = { total: 0, projetos: [] };
                            }
                            locDataRouanet[y][tUf].total += (valObj.total || 0);
                            if (valObj.projetos) {
                                locDataRouanet[y][tUf].projetos = locDataRouanet[y][tUf].projetos.concat(valObj.projetos);
                            }
                        }
                    });

                    currentLocalidadeData = locDataRouanet;
                    availableLocalidadeYears = Object.keys(locDataRouanet).sort();
                    currentLocalidadeYear = 'consolidado';
                    updateMapUI();
                } else {
                    currentLocalidadeData = null;
                    document.getElementById('map-ranking-container').innerHTML = '<div style="text-align: center; color: var(--text-secondary); margin-top: 50px;">A empresa não possui dados geográficos públicos válidos para mapear.</div>';
                    // Limpa mapa se loaded
                    if (isMapLoaded) clearMapColors();
                }

                // Renderiza Gráfico Detalhado de Barras
                currentDataMistoFilter = misto;
                document.querySelectorAll('.filter-barras-btn').forEach(b => b.classList.remove('active'));
                const btnConsol = document.querySelector('.filter-barras-btn[data-lei="consolidado"]');
                if (btnConsol) btnConsol.classList.add('active');

                renderDetalhadoBarChart(misto);

                // ==========================
                // DOSSIÊ DE INTELIGÊNCIA E SCORE
                // ==========================
                calcularDossie(data, company, mistoDedup);

            } else {
                // API do Salic caiu, demorou, ou a empresa não tem CNPJ cadastrado. Mostramos DADOS MOCK (Simulação Educativa).
                projLoading.style.display = 'none';
                document.getElementById('stat-total-rouanet').textContent = formataMoeda(1800000.00);
                document.getElementById('stat-total-esporte').textContent = formataMoeda(743000.00);
                document.getElementById('stat-total-global').textContent = formataMoeda(2543000.00);

                document.getElementById('stat-qtd-cultura').textContent = '7 (Demo)';
                document.getElementById('stat-qtd-esporte').textContent = '1 (Demo)';

                const tbodyMistoMock = document.getElementById('tbody-misto');
                tbodyMistoMock.innerHTML = `
                    <tr class="row-projeto row-cultura">
                        <td><span class="badge" style="background-color: var(--accent-primary); color: white; display:block; text-align:center; padding:0.3rem;">Rouanet</span></td>
                        <td><strong>Festival de Jazz Simulação</strong></td>
                        <td>2024</td>
                        <td><span class="badge" style="background: rgba(255,255,255,0.05); color: #94a3b8">Música</span></td>
                        <td><a href="#" class="btn btn-outline" style="font-size: 0.75rem; padding: 0.2rem 0.5rem;"><i class='bx bx-link-external'></i> Ver Projeto</a></td>
                        <td style="font-weight: 600; color: var(--accent-primary)">R$ 800.000,00</td>
                    </tr>
                    <tr class="row-projeto row-esporte">
                        <td><span class="badge" style="background-color: var(--accent-success); color: white; display:block; text-align:center; padding:0.3rem;">Esporte</span></td>
                        <td><strong>Copa do Brasil Social</strong><br><small style="color: grey;">Nº 001</small></td>
                        <td>2024</td>
                        <td><span class="badge" style="background: rgba(255,255,255,0.05); color: #94a3b8">Instituto Futuro</span></td>
                        <td><span style="font-size: 0.8rem; color: var(--text-secondary);">N/A</span></td>
                        <td style="font-weight: 600; color: var(--accent-success)">R$ 500.000,00</td>
                    </tr>
                    <tr style="opacity: 0.7; font-style: italic;"><td colspan="6" style="text-align:center; color: var(--accent-warning)">Estes dados são simulados pois o CNPJ '${company.cnpj}' não retornou histórico recente de apoio no Salic.</td></tr>
                `;

                const currentYear = new Date().getFullYear();
                const mockYears = Array.from({ length: 5 }, (_, i) => (currentYear - 4 + i).toString());
                const mockCultura = [1200000, 800000, 1500000, 2100000, 2500000];
                const mockEsporte = [0, 500000, 0, 700000, 1000000];
                renderChartMulti(mockYears, mockCultura, mockEsporte, 'consolidado');

                // Renderizar Dossie de Mentirinha pra preencher a UI
                const mockDedup = [
                    { lei: 'cultura', nome: 'Festival de Jazz', ano: currentYear, valor: 800000, segmento: 'Música' },
                    { lei: 'cultura', nome: 'Festival', ano: currentYear - 1, valor: 1500000, segmento: 'Música' },
                    { lei: 'cultura', nome: 'Festival', ano: currentYear - 2, valor: 800000, segmento: 'Música' },
                    { lei: 'cultura', nome: 'Festival', ano: currentYear - 3, valor: 1200000, segmento: 'Música' },
                    { lei: 'esporte', nome: 'Copa do Brasil Social', ano: currentYear, valor: 500000, segmento: 'Esporte Geral' }
                ];
                calcularDossie({ success: true }, company, mockDedup);
            }

        } catch (error) {
            showDashboard();
            const projLoading = document.getElementById('projetos-loading');
            projLoading.style.display = 'block';
            projLoading.style.color = 'var(--accent-danger)';
            projLoading.textContent = 'Falha na comunicação com o servidor. A API pode estar indisponível.';
        }
    }



    function renderChartMulti(labelsArray, dataCultura, dataEsporte, mode) {
        const ctx = document.getElementById('historicoChart').getContext('2d');

        if (chartInstance) {
            chartInstance.destroy();
        }

        const datasets = [];

        // Define Gradients
        const gradCultura = ctx.createLinearGradient(0, 0, 0, 400);
        gradCultura.addColorStop(0, 'rgba(59, 130, 246, 0.5)'); // Blue
        gradCultura.addColorStop(1, 'rgba(59, 130, 246, 0.0)');

        const gradEsporte = ctx.createLinearGradient(0, 0, 0, 400);
        gradEsporte.addColorStop(0, 'rgba(16, 185, 129, 0.5)'); // Green
        gradEsporte.addColorStop(1, 'rgba(16, 185, 129, 0.0)');

        if (mode === 'consolidado') {
            const dataSoma = labelsArray.map((_, i) => dataCultura[i] + dataEsporte[i]);
            datasets.push({
                label: 'Aporte Global (Soma)',
                data: dataSoma,
                borderColor: '#8b5cf6', // Purple
                backgroundColor: 'rgba(139, 92, 246, 0.2)',
                borderWidth: 3,
                pointBackgroundColor: '#fff',
                pointBorderColor: '#8b5cf6',
                pointRadius: 5,
                fill: true,
                tension: 0.4
            });
            datasets.push({
                label: 'Cultura (Rouanet)',
                data: dataCultura,
                borderColor: '#3b82f6', // Blue
                borderWidth: 2,
                borderDash: [5, 5],
                pointRadius: 0,
                fill: false,
                tension: 0.4
            });
            datasets.push({
                label: 'Esporte (LIE)',
                data: dataEsporte,
                borderColor: '#10b981', // Green
                borderWidth: 2,
                borderDash: [5, 5],
                pointRadius: 0,
                fill: false,
                tension: 0.4
            });
        } else if (mode === 'cultura') {
            datasets.push({
                label: 'Investimentos Lei Rouanet',
                data: dataCultura,
                borderColor: '#3b82f6',
                backgroundColor: gradCultura,
                borderWidth: 3,
                pointBackgroundColor: '#fff',
                pointBorderColor: '#3b82f6',
                pointRadius: 5,
                fill: true,
                tension: 0.4
            });
        } else if (mode === 'esporte') {
            datasets.push({
                label: 'Investimentos Lei do Esporte',
                data: dataEsporte,
                borderColor: '#10b981',
                backgroundColor: gradEsporte,
                borderWidth: 3,
                pointBackgroundColor: '#fff',
                pointBorderColor: '#10b981',
                pointRadius: 5,
                fill: true,
                tension: 0.4
            });
        }

        chartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labelsArray,
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false,
                },
                plugins: {
                    legend: {
                        labels: { color: '#f8fafc', font: { family: "'Inter', sans-serif", weight: '500' } }
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        titleColor: '#94a3b8',
                        titleFont: { family: "'Inter', sans-serif", size: 13 },
                        bodyColor: '#f8fafc',
                        bodyFont: { family: "'Inter', sans-serif", size: 14, weight: 'bold' },
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderWidth: 1,
                        padding: 12,
                        callbacks: {
                            label: function (context) {
                                let label = context.dataset.label || '';
                                if (label) label += ': ';
                                if (context.parsed.y !== null) {
                                    label += new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(context.parsed.y);
                                }
                                return label;
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        grid: { color: 'rgba(255, 255, 255, 0.05)' },
                        ticks: { color: '#94a3b8' } /*,
                        Abaixo formataria em BRL o index.Y, mas como a magnitude varia, deixamos a barra padrao
                        */
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: '#94a3b8' }
                    }
                }
            }
        });
    }

    function renderSazonalidade(labelsArray, dataArray) {
        const ctx = document.getElementById('sazonalidadeChart').getContext('2d');
        if (sazonalidadeChartInstance) sazonalidadeChartInstance.destroy();

        sazonalidadeChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labelsArray,
                datasets: [{
                    label: 'Projetos Aprovados por Mês',
                    data: dataArray,
                    backgroundColor: 'rgba(59, 130, 246, 0.7)',
                    borderWidth: 0,
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        titleColor: '#94a3b8',
                        titleFont: { family: "'Inter', sans-serif", size: 13 },
                        bodyColor: '#f8fafc',
                        bodyFont: { family: "'Inter', sans-serif", size: 14, weight: 'bold' },
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderWidth: 1,
                        padding: 12,
                        callbacks: {
                            label: function (context) {
                                let label = context.dataset.label || '';
                                if (label) label += ': ';
                                if (context.parsed.y !== null) {
                                    label += context.parsed.y + (context.parsed.y === 1 ? ' projeto aprovado' : ' projetos aprovados');
                                }
                                return label;
                            }
                        }
                    }
                },
                scales: {
                    y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { stepSize: 1, color: '#94a3b8' } },
                    x: { grid: { display: false }, ticks: { color: '#94a3b8' } }
                }
            }
        });
    }

    function renderSegmentacao(labelsArray, dataArray) {
        const ctx = document.getElementById('segmentacaoChart').getContext('2d');
        if (segmentacaoChartInstance) segmentacaoChartInstance.destroy();

        segmentacaoChartInstance = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labelsArray,
                datasets: [{
                    data: dataArray,
                    backgroundColor: [
                        '#3b82f6', '#10b981', '#f43f5e', '#eab308', '#a855f7', '#6366f1', '#14b8a6'
                    ],
                    borderWidth: 2,
                    borderColor: '#1e293b'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right', labels: { color: '#f8fafc', font: { size: 11, family: "'Inter', sans-serif" } } },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        bodyFont: { family: "'Inter', sans-serif", size: 14, weight: 'bold' },
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderWidth: 1,
                        padding: 12,
                        callbacks: {
                            label: function (context) {
                                let label = context.label || '';
                                if (label) label += ': ';
                                if (context.parsed !== null) {
                                    label += new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(context.parsed);
                                }
                                return label;
                            }
                        }
                    }
                }
            }
        });
    }

    function updateSazonalidadeEsporteUI() {
        if (!currentSazEspData) return;
        document.getElementById('saz-esp-year-label').textContent = currentSazEspYear === 'consolidado' ? 'Consolidado' : currentSazEspYear;
        const yearData = currentSazEspData[currentSazEspYear] || {};
        const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
        const labels = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
        const dataArr = months.map(m => yearData[m] || 0);

        renderSazonalidadeEsporte(labels, dataArr);
    }

    function renderSazonalidadeEsporte(labelsArray, dataArray) {
        const ctx = document.getElementById('sazonalidadeEsporteChart').getContext('2d');
        if (sazonalidadeEsporteChartInstance) sazonalidadeEsporteChartInstance.destroy();

        sazonalidadeEsporteChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labelsArray,
                datasets: [{
                    label: 'Projetos Aprovados por Mês',
                    data: dataArray,
                    backgroundColor: 'rgba(16, 185, 129, 0.7)',
                    borderWidth: 0,
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                let label = context.dataset.label || '';
                                if (label) label += ': ';
                                if (context.parsed.y !== null) {
                                    label += context.parsed.y + (context.parsed.y === 1 ? ' projeto aprovado' : ' projetos aprovados');
                                }
                                return label;
                            }
                        }
                    }
                },
                scales: {
                    y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { stepSize: 1, color: '#94a3b8' } },
                    x: { grid: { display: false }, ticks: { color: '#94a3b8' } }
                }
            }
        });
    }

    let tipoEsporteChartInstance = null;
    function renderTipoEsporteChart(labelsArray, dataArray) {
        const ctx = document.getElementById('tipoEsporteChart').getContext('2d');
        if (tipoEsporteChartInstance) tipoEsporteChartInstance.destroy();

        tipoEsporteChartInstance = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labelsArray,
                datasets: [{
                    data: dataArray,
                    backgroundColor: [
                        '#3b82f6', '#eab308', '#f43f5e', '#a855f7', '#14b8a6', '#f97316', '#8b5cf6', '#10b981'
                    ],
                    borderWidth: 2,
                    borderColor: '#1e293b'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 10 } } },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                let label = context.label || '';
                                if (label) label += ': ';
                                if (context.parsed !== null) {
                                    label += new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(context.parsed);
                                }
                                return label;
                            }
                        }
                    }
                }
            }
        });
    }

    let detalhadoBarChartInstance = null;
    let isDrillDownActive = false; // Estado global para controlar se exibimos Totais Agrupados ou Projetos Empilhados

    function renderDetalhadoBarChart(mistoArray) {
        const ctx = document.getElementById('detalhadoBarChart').getContext('2d');
        if (detalhadoBarChartInstance) detalhadoBarChartInstance.destroy();

        let projetosData = {};
        let anosSet = new Set();
        let totaisData = {};
        let sumCultura = 0;
        let sumEsporte = 0;

        mistoArray.forEach(p => {
            const anoStr = (p.ano && p.ano !== 'N/A') ? String(p.ano).substring(0, 4) : '2021';
            let ano = parseInt(anoStr);
            if (isNaN(ano)) ano = 2021;
            if (ano < 2021) return;

            anosSet.add(ano);

            // Preparação pro modo Detalhado
            if (!projetosData[p.nome]) {
                projetosData[p.nome] = { lei: p.lei, anos: {} };
            }
            projetosData[p.nome].anos[ano] = (projetosData[p.nome].anos[ano] || 0) + p.valor;

            // Preparação pro modo Agrupado
            if (!totaisData[ano]) {
                totaisData[ano] = { cultura: 0, esporte: 0 };
            }
            if (p.lei === 'cultura') { totaisData[ano].cultura += p.valor; sumCultura += p.valor; }
            else { totaisData[ano].esporte += p.valor; sumEsporte += p.valor; }
        });

        let sortedYears = Array.from(anosSet).sort((a, b) => a - b).map(String);
        if (sortedYears.length === 0) {
            sortedYears = [String(new Date().getFullYear())];
        }

        let datasets = [];

        if (isDrillDownActive) {
            // MODO DETALHADO (Projetos Empilhados Grouped)
            const colorPaletteCultura = ['#1e40af', '#2563eb', '#3b82f6', '#60a5fa', '#93c5fd', '#1d4ed8', '#1e3a8a'];
            const colorPaletteEsporte = ['#065f46', '#10b981', '#34d399', '#6ee7b7', '#059669', '#047857', '#064e3b'];

            let cIdx = 0;
            let eIdx = 0;

            for (const [nome, pData] of Object.entries(projetosData)) {
                let dataArr = sortedYears.map(y => pData.anos[y] || 0);

                let color;
                let groupStackName;

                if (pData.lei === 'cultura') {
                    color = colorPaletteCultura[cIdx % colorPaletteCultura.length];
                    cIdx++;
                    groupStackName = 'Rouanet';
                } else {
                    color = colorPaletteEsporte[eIdx % colorPaletteEsporte.length];
                    eIdx++;
                    groupStackName = 'Esporte (LIE)';
                }

                datasets.push({
                    label: nome,
                    data: dataArr,
                    backgroundColor: color,
                    stack: groupStackName,
                    borderWidth: 1,
                    borderColor: 'rgba(15, 23, 42, 0.8)'
                });
            }
        } else {
            // MODO AGRUPADO (Totais por Ano)
            let culturaArr = sortedYears.map(y => totaisData[y] ? totaisData[y].cultura : 0);
            let esporteArr = sortedYears.map(y => totaisData[y] ? totaisData[y].esporte : 0);

            if (sumCultura > 0) {
                datasets.push({
                    label: 'Cultura (Rouanet) Total',
                    data: culturaArr,
                    backgroundColor: '#3b82f6',
                    borderRadius: 4
                });
            }
            if (sumEsporte > 0) {
                datasets.push({
                    label: 'Esporte (LIE) Total',
                    data: esporteArr,
                    backgroundColor: '#10b981',
                    borderRadius: 4
                });
            }
        }

        let dynamicTitle = isDrillDownActive
            ? 'Gráfico Detalhado Expandido: Passe o mouse para focar num projeto exato. CLIQUE EM QUALQUER BARRA PARA CONTRAIR DE VOLTA AOS TOTAIS.'
            : 'Gráfico Agrupado: Visão consolidada de Cultura vs Esporte. CLIQUE NAS BARRAS PARA SUBDIVIDIR PELOS PROJETOS (DRILL-DOWN).';

        detalhadoBarChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: sortedYears,
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: (e, activeElements) => {
                    isDrillDownActive = !isDrillDownActive;
                    renderDetalhadoBarChart(mistoArray);
                },
                interaction: {
                    mode: isDrillDownActive ? 'nearest' : 'index',
                    intersect: isDrillDownActive ? true : false,
                },
                plugins: {
                    title: {
                        display: true,
                        text: dynamicTitle,
                        color: '#64748b',
                        font: { size: 10, weight: 'normal', style: 'italic' },
                        padding: { bottom: 15 }
                    },
                    legend: { display: !isDrillDownActive, labels: { color: '#94a3b8' } },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                let label = context.dataset.label || '';
                                if (label) label += ': ';
                                if (context.parsed.y !== null) {
                                    label += new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(context.parsed.y);
                                }
                                return label;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        stacked: isDrillDownActive,
                        grid: { display: false },
                        ticks: { color: '#94a3b8' }
                    },
                    y: {
                        stacked: isDrillDownActive,
                        beginAtZero: true,
                        grid: { color: 'rgba(255, 255, 255, 0.05)' },
                        ticks: { color: '#94a3b8' }
                    }
                }
            }
        });
    }

    // Configuração dos Botões de Filtro do Gráfico Inferior (Stacked Bars)
    let currentDataMistoFilter = []; // Armazena a versao global para o filtro

    document.querySelectorAll('.filter-barras-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            document.querySelectorAll('.filter-barras-btn').forEach(b => b.classList.remove('active'));
            this.classList.add('active');

            const selectedLei = this.getAttribute('data-lei');
            let filteredArray = [];

            if (selectedLei === 'consolidado') {
                filteredArray = currentDataMistoFilter;
            } else {
                filteredArray = currentDataMistoFilter.filter(p => p.lei === selectedLei);
            }

            renderDetalhadoBarChart(filteredArray);
        });
    });

    // ==========================================
    // SISTEMA DE MAPA DE CALOR (HEATMAP) E RANKING
    // ==========================================

    async function initMap() {
        try {
            const res = await fetch('/static/js/brazil.svg');
            const svgText = await res.text();
            document.getElementById('mapa-brasil').innerHTML = svgText;
            isMapLoaded = true;

            // Setup Tooltips via Event Delegation
            const mapDom = document.querySelector('#mapa-brasil svg');
            const tooltip = document.getElementById('map-tooltip');

            mapDom.addEventListener('mousemove', (e) => {
                if (e.target.tagName === 'path') {
                    const localId = e.target.id;
                    if (!localId) return;

                    const ufCode = localId; // 35 = SP
                    if (!mapUFNames[ufCode]) return;

                    // Fetch data
                    let val = 0;
                    let pct = 0;
                    if (currentLocalidadeData && currentLocalidadeData[currentLocalidadeYear]) {
                        const yearData = currentLocalidadeData[currentLocalidadeYear];

                        // Temos o Code (35). Precisamos olhar no obj yearData que tem chave "SP"
                        const ufAbbr = Object.keys(mapUFsReverse).find(key => mapUFsReverse[key] === ufCode);
                        if (ufAbbr && yearData[ufAbbr]) {
                            val = yearData[ufAbbr].total || 0;
                            const totalAno = Object.values(yearData).reduce((a, b) => a + (b.total || 0), 0);
                            if (totalAno > 0) pct = ((val / totalAno) * 100).toFixed(1);
                        }
                    }

                    document.getElementById('map-tt-uf').textContent = mapUFNames[ufCode];
                    document.getElementById('map-tt-val').textContent = formataMoeda(val);
                    document.getElementById('map-tt-pct').textContent = pct + '% do total neste período';

                    // Se for 0, deixa vermelho suave no bolinha
                    if (val === 0) {
                        document.getElementById('map-tt-color').style.background = '#64748b';
                    } else {
                        document.getElementById('map-tt-color').style.background = 'var(--accent-success)';
                    }

                    tooltip.style.display = 'block';

                    // Offsets p não prender mouse
                    tooltip.style.left = (e.pageX + 15) + 'px';
                    tooltip.style.top = (e.pageY + 15) + 'px';
                }
            });

            mapDom.addEventListener('mouseout', (e) => {
                if (e.target.tagName === 'path') {
                    tooltip.style.display = 'none';
                }
            });

        } catch (err) {
            console.error("Falha ao carregar SVG Brasil B2B", err);
            document.getElementById('mapa-brasil').innerHTML = '<p>Erro ao carregar mapa.</p>';
        }
    }

    document.getElementById('map-prev').addEventListener('click', () => {
        if (!availableLocalidadeYears.length) return;
        let idx = availableLocalidadeYears.indexOf(currentLocalidadeYear);
        if (idx > 0) {
            currentLocalidadeYear = availableLocalidadeYears[idx - 1];
            updateMapUI();
        }
    });

    document.getElementById('map-next').addEventListener('click', () => {
        if (!availableLocalidadeYears.length) return;
        let idx = availableLocalidadeYears.indexOf(currentLocalidadeYear);
        if (idx < availableLocalidadeYears.length - 1) {
            currentLocalidadeYear = availableLocalidadeYears[idx + 1];
            updateMapUI();
        }
    });

    function extractUF(dirtyUfString) {
        // Tenta achar a Sigla na sujeira
        // "São Paulo" -> "SP"
        const clean = dirtyUfString.trim().toUpperCase();
        if (mapUFsReverse[clean]) return clean; // Ja é Sigla
        // Tratamento simples
        if (clean.includes("PAULO")) return "SP";
        if (clean.includes("JANEIRO")) return "RJ";
        if (clean.includes("MINAS")) return "MG";
        if (clean.includes("BAHIA")) return "BA";
        if (clean.includes("PARAN")) return "PR";
        if (clean.includes("GRANDE DO SUL")) return "RS";
        if (clean.includes("CATARINA")) return "SC";
        if (clean.includes("FEDERAL") || clean.includes("BRASILIA")) return "DF";
        if (clean.includes("CEAR")) return "CE";
        if (clean.includes("PERNAMBUCO")) return "PE";
        if (clean.includes("GOI")) return "GO";
        if (clean.includes("ESPI")) return "ES";
        if (clean.includes("MATO GROSSO DO SUL")) return "MS";
        if (clean.includes("AMAZONAS")) return "AM";
        if (clean.includes("MATO GROSSO")) return "MT";
        // fallback
        if (clean.includes("NÃO") || clean.includes("NAO") || clean === "N/A" || clean === "NA") return "NI";
        return dirtyUfString.substring(0, 2).toUpperCase(); // Arriscado mas se a sigla veio certa
    }

    function clearMapColors() {
        if (!isMapLoaded) return;
        const paths = document.querySelectorAll('#mapa-brasil svg path');
        paths.forEach(p => { p.style.fill = 'rgba(255,255,255,0.02)'; });
    }

    function updateMapUI() {
        if (!currentLocalidadeData) return;
        const labelEl = document.getElementById('map-year-label');
        if (currentLocalidadeYear === 'consolidado') {
            labelEl.textContent = 'Consolidado (Multi-Ano)';
        } else {
            labelEl.textContent = `Apenas ${currentLocalidadeYear}`;
        }

        const yearData = currentLocalidadeData[currentLocalidadeYear] || {};

        // 1. Limpar Ranking
        const rankingContainer = document.getElementById('map-ranking-container');
        rankingContainer.innerHTML = '';

        const totaisArray = [];
        let maxVal = 0;
        let totalVal = 0;

        // Processar Dados
        for (const [uf, valObj] of Object.entries(yearData)) {
            const v = valObj.total || 0;
            if (v > 0) {
                totaisArray.push({ uf, total: v, projetos: valObj.projetos || [] });
                if (v > maxVal) maxVal = v;
                totalVal += v;
            }
        }

        totaisArray.sort((a, b) => b.total - a.total);

        if (totaisArray.length === 0) {
            rankingContainer.innerHTML = '<div style="text-align: center; color: var(--text-secondary); margin-top: 50px;">Nenhum Aporte Regional Neste Período.</div>';
            clearMapColors();
            return;
        }

        // 2. Pintar SVG Heatmap
        if (isMapLoaded) {
            const paths = document.querySelectorAll('#mapa-brasil svg path');
            paths.forEach(p => {
                const sid = p.id;
                const siglaDoEstado = Object.keys(mapUFsReverse).find(key => mapUFsReverse[key] === sid);

                if (siglaDoEstado && yearData[siglaDoEstado]) {
                    const v = yearData[siglaDoEstado].total || 0;
                    const intensidade = v / maxVal; // 0.0 até 1.0
                    // Cores (Cold: azul escuro/background, Hot: Verde vivo)
                    // '#166534' dark -> '#10b981' vivo

                    // Podemos interpolar rgb.
                    // Para simplificar, vou utilizar alpha no HSL do verde.
                    // rgba(16, 185, 129, alpha)
                    const baseAlpha = 0.15; // Mínimo pra aparecer que teve aportes
                    const dynamicAlpha = baseAlpha + (intensidade * 0.85);
                    p.style.fill = `rgba(16, 185, 129, ${dynamicAlpha})`;
                } else {
                    p.style.fill = 'rgba(255,255,255,0.02)'; // Clean slate
                }
            });
        }

        // 3. Montar Ranking Dom (Sanfona Múltipla)
        totaisArray.forEach((rank, rIndex) => {
            let fullUfName = rank.uf === "NI" || rank.uf === "NÃ" ? "Não Informado / Nacional" : rank.uf;
            if (rank.uf !== "NI" && rank.uf !== "NÃ" && mapUFsReverse[rank.uf] && mapUFNames[mapUFsReverse[rank.uf]]) {
                fullUfName = mapUFNames[mapUFsReverse[rank.uf]];
            }

            const pctFill = (rank.total / maxVal) * 100;

            // Construir HTML dos sub-projetos desduplicados
            let projetosHTML = '';
            if (rank.projetos && rank.projetos.length > 0) {
                let pMap = {};
                rank.projetos.forEach(p => { pMap[p.nome] = (pMap[p.nome] || 0) + p.valor; });

                projetosHTML = Object.entries(pMap).map(([pName, pVal]) => `
                    <div style="display:flex; justify-content:space-between; align-items:center; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.05);">
                        <span style="font-size:0.75rem; color:#cbd5e1; max-width:70%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${pName}">${pName}</span>
                        <span style="font-size:0.75rem; color:var(--text-primary); font-family:monospace;">${formataMoeda(pVal)}</span>
                    </div>
                `).join('');
            } else {
                projetosHTML = `<div style="font-size:0.75rem; color:#64748b;">Nenhum detalhe adicional reportado.</div>`;
            }

            const accId = `acc-${rIndex}`;

            rankingContainer.innerHTML += `
               <div class="map-rank-item" style="cursor:pointer;" onclick="const d = document.getElementById('${accId}'); if(d.style.display==='none'){ d.style.display='block'; this.querySelector('i').classList.replace('bx-chevron-right', 'bx-chevron-down'); }else{ d.style.display='none'; this.querySelector('i').classList.replace('bx-chevron-down', 'bx-chevron-right'); }">
                    <div class="map-rank-header" style="display:flex; justify-content:space-between; align-items:center;">
                        <span style="font-weight: 500"><i class='bx bx-chevron-right' style="color:var(--text-secondary); margin-right:4px; font-size:1.1rem; vertical-align:middle;"></i>${fullUfName}</span>
                        <span style="color: var(--accent-success); font-weight: 600">${formataMoeda(rank.total)}</span>
                    </div>
                    <div class="map-rank-bar-bg" style="margin-top:6px;">
                        <div class="map-rank-bar-fill" style="width: 0%" data-target-width="${pctFill}%"></div>
                    </div>
                    <div id="${accId}" style="display:none; margin-top:10px; padding: 10px; background:rgba(0,0,0,0.2); border-radius:6px; border-left: 2px solid var(--accent-success);">
                        ${projetosHTML}
                    </div>
               </div>
            `;
        });

        // Trigger animation
        setTimeout(() => {
            const bars = document.querySelectorAll('.map-rank-bar-fill');
            bars.forEach(b => b.style.width = b.getAttribute('data-target-width'));
        }, 50);

    }

    // ==========================================
    // NOTÍCIAS DA EMPRESA (CLIPPING GERAL)
    // ==========================================

    async function fetchCompanyNews(companyName) {

        const loadingEl = document.getElementById('noticias-loading');
        const gridEl = document.getElementById('news-grid');
        const footerBtn = document.getElementById('news-footer');
        const linkBtn = document.getElementById('btn-more-news');

        loadingEl.style.display = 'block';
        gridEl.innerHTML = "";
        footerBtn.style.display = 'none';

        try {
            const res = await fetch(`/api/news/${encodeURIComponent(companyName)}`);
            const data = await res.json();

            loadingEl.style.display = 'none';

            if (!data.success || !data.news || data.news.length === 0) {
                gridEl.innerHTML = `
                    <div style="grid-column: 1 / -1; text-align: center; color: var(--text-secondary); padding: 40px; background: rgba(255,255,255,0.02); border-radius: 8px;">
                        <i class='bx bx-news' style="font-size: 2rem; margin-bottom: 10px; color: #64748b;"></i>
                        <p>Nenhuma notícia relevante ou fato corporativo encontrado nos últimos 24 meses para esta empresa.</p>
                    </div>`;
                return;
            }

            data.news.forEach(noticia => {
                // Parse Date para formato BR amigável
                const dataFormatada = new Date(noticia.published).toLocaleDateString('pt-BR', {
                    day: '2-digit', month: 'short', year: 'numeric'
                });

                gridEl.innerHTML += `
                    <div class="stat-card glass" style="padding: 15px; display: flex; flex-direction: column; justify-content: space-between; border-left: 3px solid var(--accent-primary);">
                        <div>
                            <span class="badge" style="background: rgba(255,255,255,0.05); color: #94a3b8; font-size: 0.65rem; margin-bottom: 10px; display: inline-block;">
                                ${noticia.source}
                            </span>
                            <h4 style="font-size: 0.95rem; color: var(--text-primary); margin-bottom: 10px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;">
                                ${noticia.title}
                            </h4>
                        </div>
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 15px; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 10px;">
                            <span style="font-size: 0.75rem; color: var(--text-secondary);"><i class='bx bx-time-five'></i> ${dataFormatada}</span>
                            <a href="${noticia.link}" target="_blank" style="color: var(--accent-primary); text-decoration: none; font-size: 0.8rem; font-weight: 500; display: flex; align-items: center; gap: 4px;">
                                Ler <i class='bx bx-right-arrow-alt'></i>
                            </a>
                        </div>
                    </div>
                `;
            });

            if (data.search_url) {
                linkBtn.href = data.search_url;
                footerBtn.style.display = 'block';
            }

        } catch (error) {
            console.error("Erro ao buscar notícias:", error);
            loadingEl.style.display = 'none';
            gridEl.innerHTML = `<p style="color: #f87171; text-align: center; grid-column: 1 / -1;">Falha ao conectar com o serviço de notícias da aplicação.</p>`;
        }
    }

    // ==========================================
    // ANÁLISE DO DOSSIÊ (IA SIMULADA / HEURÍSTICA)
    // ==========================================
    function calcularDossie(data, company, mistoDedup) {
        const textEl = document.getElementById('dossie-resumo-texto');
        const scoreValEl = document.getElementById('dossie-score-value');
        const scoreLabelEl = document.getElementById('dossie-score-label');

        if (!mistoDedup || mistoDedup.length === 0) {
            textEl.innerHTML = `O CNPJ <strong>${formatCNPJ(company.cnpj)}</strong> não apresentou histórico público de incentivos (Rouanet ou Esporte) no período recente analizado.`;
            scoreValEl.textContent = '0';
            scoreValEl.style.color = '#ef4444';
            scoreLabelEl.textContent = 'Sem incentivos recentes';
            return;
        }

        let score = 0;
        let anosAtivos = new Set();
        let totalValor = 0;
        let leis = new Set();
        let segmentosCount = {};

        mistoDedup.forEach(p => {
            const anoSafe = p.ano ? p.ano.toString().trim() : '';
            if (anoSafe.length === 4) anosAtivos.add(anoSafe);

            totalValor += (p.valor || 0);
            if (p.lei) leis.add(p.lei);
            if (p.segmento && p.segmento !== 'Não Informado') {
                segmentosCount[p.segmento] = (segmentosCount[p.segmento] || 0) + 1;
            }
        });

        // 1. Recorrência (0 a 50pts)
        const anosCount = anosAtivos.size;
        score += Math.min(50, anosCount * 12.5); // 4 = 50

        // 2. Diversificação (0 a 20pts)
        if (leis.size > 1) score += 20;
        else score += 10;

        // 3. Volume (0 a 30pts)
        if (totalValor > 5000000) score += 30;
        else if (totalValor > 1000000) score += 20;
        else score += 10;

        score = Math.floor(score);
        let color = '#3b82f6';
        let feedback = 'Média';
        if (score >= 80) { color = '#10b981'; feedback = 'Altíssima'; }
        else if (score >= 60) { color = '#3b82f6'; feedback = 'Alta'; }
        else if (score >= 40) { color = '#f59e0b'; feedback = 'Média'; }
        else { color = '#ef4444'; feedback = 'Baixa'; }

        scoreValEl.textContent = score;
        scoreValEl.style.color = color;
        scoreLabelEl.textContent = `Probabilidade ${feedback}`;

        // Perfil Narrativo
        let topSegmento = 'Multidisciplinar';
        if (Object.keys(segmentosCount).length > 0) {
            topSegmento = Object.keys(segmentosCount).reduce((a, b) => segmentosCount[a] > segmentosCount[b] ? a : b);
        }

        const currentYear = new Date().getFullYear();
        const investiuUltimoAno = anosAtivos.has(currentYear.toString()) || anosAtivos.has((currentYear - 1).toString());

        let perfilDesc = '';
        if (anosCount >= 4) {
            perfilDesc = `Apoiador **assíduo**, sustentando projetos em <strong>${anosCount} ciclos fiscais</strong> seguidos. `;
        } else if (anosCount > 1) {
            perfilDesc = `Apoiador **esporádico**, com presença em <strong>${anosCount} anos</strong> nas plataformas de fomento oficiais. `;
        } else {
            perfilDesc = `Apoiador **iniciante ou pontual**, registrando apenas 1 ciclo com captações capturadas. `;
        }

        perfilDesc += `As destinações corporativas sugerem afinidade principal com iniciativas de <strong>${topSegmento}</strong>, somando um acumulado aprovado de <strong>${formataMoeda(totalValor)}</strong>. `;

        if (investiuUltimoAno) {
            perfilDesc += `<br><br><span style="color:var(--accent-success); font-size: 0.9em;"><i class='bx bx-check-circle'></i> <strong>Elegibilidade Alta:</strong> Operou com leis de incentivo no último fecho (fiscal/ano de apuração). Tendência positiva de renovação orçamentária para a esteira ESG/Marketing deste ano.</span>`;
        } else {
            perfilDesc += `<br><br><span style="color:var(--accent-warning); font-size: 0.9em;"><i class='bx bx-error-circle'></i> <strong>Alerta de Churn:</strong> Sem novos recibos oficiais mapeados recentemente. O orçamento de patrocínios pode ter sido internalizado, congelado, ou direcionado para verbas não-incentivadas.</span>`;
        }

        textEl.innerHTML = perfilDesc.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    }

    // ==========================================
    // MODAL UNIDADES PAGADORAS
    // ==========================================
    window.abrirModalUnidades = function() {
        const modal = document.getElementById('modal-unidades-pagadoras');
        if (modal) {
            modal.classList.remove('hidden');
            document.body.style.overflow = 'hidden'; // Evita rolagem da página atrás do modal
        }
    };

    const btnCloseModal = document.getElementById('close-modal-unidades');
    if (btnCloseModal) {
        btnCloseModal.addEventListener('click', () => {
            const modal = document.getElementById('modal-unidades-pagadoras');
            if (modal) {
                modal.classList.add('hidden');
                document.body.style.overflow = '';
            }
        });
    }

    // Fechar ao clicar fora do modal
    const modalBackdrop = document.getElementById('modal-unidades-pagadoras');
    if (modalBackdrop) {
        modalBackdrop.addEventListener('click', (e) => {
            if (e.target === modalBackdrop) {
                modalBackdrop.classList.add('hidden');
                document.body.style.overflow = '';
            }
        });
    }

});
