// Página do simulador. Opções na URL: ?medir=1&rotulo=NOME (a página mede a si mesma por 60 s e envia o
// resumo a /api/medida; serve para comparar com e sem a extensão), ?semLimite=1, ?travar=1, ?vazar=1, ?atraso=N (ms),
// ?vazarTroca=1 (retém ~1 MB por troca de ativo), ?semReconexao=1 (não reconecta o feed).
(() => {
  const params = new URLSearchParams(location.search);
  const semLimite = params.get('semLimite') === '1';
  const atraso = Number(params.get('atraso')) || 0;
  const vazarTroca = params.get('vazarTroca') === '1';
  const semReconexao = params.get('semReconexao') === '1';
  const $ = (sel) => document.querySelector(sel);
  const preco = $('#preco');
  const bookRows = document.querySelectorAll('#book tbody tr');
  const negocios = $('#negocios tbody');
  const ATIVOS = ['PETR4', 'VALE3', 'ITUB4', 'BBDC4', 'ABEV3', 'PETR3', 'BBAS3', 'WEGE3', 'RENT3', 'MGLU3'];

  fetch('/api/cotacoes').catch(() => {});
  fetch('/api/ordem', { method: 'POST' }).catch(() => {});
  fetch('/api/consulta', { method: 'POST' }).catch(() => {});

  // Auto-medição: quadros e tarefas longas vistos pela própria página, independentes da extensão.
  if (params.get('medir') === '1') {
    const m = { rotulo: params.get('rotulo') || 'sem-rotulo', quadros: 0, perdidos: 0, maiorIntervaloMs: 0, tarefasLongas: 0, tarefasLongasMs: 0 };
    let ultimo = null;
    const inicio = performance.now();
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { m.tarefasLongas += 1; m.tarefasLongasMs += e.duration; } })
        .observe({ type: 'longtask', buffered: true });
    } catch {}
    const quadro = (t) => {
      if (ultimo !== null) {
        const gap = t - ultimo;
        m.quadros += 1;
        if (gap > 33) m.perdidos += 1;
        if (gap > m.maiorIntervaloMs) m.maiorIntervaloMs = gap;
      }
      ultimo = t;
      if (t - inicio < 60000) requestAnimationFrame(quadro);
      else {
        m.duracaoS = Math.round((t - inicio) / 1000);
        m.tarefasLongasMs = Math.round(m.tarefasLongasMs);
        m.maiorIntervaloMs = Math.round(m.maiorIntervaloMs);
        fetch('/api/medida', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) }).catch(() => {});
        document.title = `medido: ${m.rotulo}`;
      }
    };
    requestAnimationFrame(quadro);
  }

  if (params.get('travar') === '1') {
    setInterval(() => {
      const fim = performance.now() + 80;
      while (performance.now() < fim) { /* laço ocupado de propósito */ }
    }, 2000);
  }
  if (params.get('vazar') === '1') window.__vazamento = [];
  if (vazarTroca) window.__vazamentoTroca = [];

  // Gráfico em canvas: limpa e traça uma linha aleatória.
  const canvas = $('#grafico canvas');
  const g = canvas.getContext('2d');
  function desenhar() {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.beginPath();
    g.moveTo(0, 100);
    for (let x = 20; x <= canvas.width; x += 20) g.lineTo(x, 20 + Math.random() * 160);
    g.stroke();
  }
  desenhar();

  function aplicar(p) {
    preco.textContent = p.toFixed(2);
    bookRows.forEach((tr, i) => {
      tr.cells[0].textContent = (p - (i + 1) * 0.01).toFixed(2);
      tr.cells[1].textContent = (p + (i + 1) * 0.01).toFixed(2);
    });
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${new Date().toLocaleTimeString('pt-BR')}</td><td>${p.toFixed(2)}</td>`;
    negocios.insertBefore(tr, negocios.firstChild);
    if (!semLimite) while (negocios.rows.length > 50) negocios.deleteRow(negocios.rows.length - 1);
    desenhar(); // tick do gráfico
  }

  // Feed com reconexão.
  const erroConexao = $('#erro-conexao');
  function conectarFeed() {
    const feed = new WebSocket(`ws://${location.host}/feed`);
    feed.addEventListener('open', () => { erroConexao.hidden = true; });
    feed.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.t !== 'q') return;
      if (window.__vazamento) window.__vazamento.push(new Array(25000).fill(1));
      if (atraso > 0) setTimeout(() => aplicar(msg.p), atraso);
      else aplicar(msg.p);
    });
    feed.addEventListener('close', () => {
      erroConexao.hidden = false;
      if (!semReconexao) setTimeout(conectarFeed, 500);
    });
  }
  conectarFeed();
  new WebSocket(`ws://${location.host}/chat`);

  $('#comprar').addEventListener('click', () => {
    fetch('/api/ordem', { method: 'POST' }).catch(() => {});
  });

  // Troca de ativo (lista e sugestões).
  const ativo = $('#ativo');
  const sugestoes = $('#sugestoes');
  function trocarAtivo(s) {
    setTimeout(() => {
      ativo.textContent = s;
      if (vazarTroca) window.__vazamentoTroca.push(new Array(256 * 1024).fill(1));
      desenhar();
    }, 30);
  }
  document.querySelectorAll('.ticker').forEach((li) => {
    li.addEventListener('click', () => trocarAtivo(li.dataset.s));
  });
  sugestoes.addEventListener('click', (event) => {
    const li = event.target.closest('.sugestao');
    if (!li) return;
    trocarAtivo(li.dataset.s);
    sugestoes.innerHTML = '';
  });

  // Intervalo do gráfico.
  document.querySelectorAll('.intervalo').forEach((b) => {
    b.addEventListener('click', () => setTimeout(desenhar, 20));
  });

  // Busca.
  $('#busca').addEventListener('input', (event) => {
    const texto = event.target.value.trim().toUpperCase();
    setTimeout(() => {
      const achados = texto ? ATIVOS.filter((a) => a.startsWith(texto)).slice(0, 5) : [];
      sugestoes.innerHTML = achados.map((a) => `<li class="sugestao" data-s="${a}">${a}</li>`).join('');
    }, 40);
  });

  // Favoritos.
  const favoritos = $('#favoritos');
  $('#fav-add').addEventListener('click', () => {
    const li = document.createElement('li');
    li.textContent = ativo.textContent;
    favoritos.appendChild(li);
    fetch('/api/favorito', { method: 'POST' }).catch(() => {});
  });
  $('#fav-rem').addEventListener('click', () => {
    if (favoritos.lastElementChild) favoritos.lastElementChild.remove();
    fetch('/api/favorito', { method: 'POST' }).catch(() => {});
  });

  // Telas do menu.
  const conteudo = $('#conteudo');
  document.querySelectorAll('.menu-item').forEach((a) => {
    a.addEventListener('click', () => {
      setTimeout(() => {
        conteudo.innerHTML = Array.from({ length: 50 }, (_, i) => `<p>${a.dataset.t} ${i + 1}</p>`).join('');
      }, 25);
    });
  });

  // Painel de detalhes: abrir cria, fechar remove.
  $('#abrir-detalhe').addEventListener('click', () => {
    if ($('#detalhe')) return;
    const div = document.createElement('div');
    div.id = 'detalhe';
    div.innerHTML = '<p>Detalhes do ativo</p><button id="fechar-detalhe">Fechar</button>';
    div.querySelector('#fechar-detalhe').addEventListener('click', () => div.remove());
    document.body.appendChild(div);
  });

  // Lista grande: 5000 linhas.
  $('#lista-grande tbody').innerHTML = Array.from({ length: 5000 },
    (_, i) => `<tr><td>${ATIVOS[i % ATIVOS.length]}</td><td>${(10 + (i % 90)).toFixed(2)}</td></tr>`).join('');

  // Tabela ordenável e filtrável: 100 linhas.
  const tabela = $('#tabela');
  let linhas = Array.from({ length: 100 }, (_, i) => [ATIVOS[i % ATIVOS.length], Math.round(Math.random() * 10000) / 100]);
  let filtro = '';
  const sentido = {};
  function renderTabela() {
    const tbody = document.createElement('tbody');
    tbody.innerHTML = linhas
      .filter(([a]) => !filtro || a.includes(filtro))
      .map(([a, p]) => `<tr><td>${a}</td><td>${p.toFixed(2)}</td></tr>`).join('');
    tabela.replaceChild(tbody, tabela.tBodies[0]);
  }
  renderTabela();
  document.querySelectorAll('.ordenar').forEach((th) => {
    th.addEventListener('click', () => {
      const c = Number(th.dataset.c);
      sentido[c] = -(sentido[c] || -1);
      linhas = [...linhas].sort((x, y) => (x[c] > y[c] ? 1 : x[c] < y[c] ? -1 : 0) * sentido[c]);
      renderTabela();
    });
  });
  $('#filtro').addEventListener('input', (event) => {
    filtro = event.target.value.trim().toUpperCase();
    renderTabela();
  });
})();
