// Página do simulador. Opções na URL: ?semLimite=1, ?travar=1, ?vazar=1, ?atraso=N (ms).
(() => {
  const params = new URLSearchParams(location.search);
  const semLimite = params.get('semLimite') === '1';
  const atraso = Number(params.get('atraso')) || 0;
  const preco = document.getElementById('preco');
  const bookRows = document.querySelectorAll('#book tbody tr');
  const negocios = document.querySelector('#negocios tbody');

  fetch('/api/cotacoes').catch(() => {});
  fetch('/api/ordem', { method: 'POST' }).catch(() => {});
  fetch('/api/consulta', { method: 'POST' }).catch(() => {});

  if (params.get('travar') === '1') {
    setInterval(() => {
      const fim = performance.now() + 80;
      while (performance.now() < fim) { /* laço ocupado de propósito */ }
    }, 2000);
  }
  if (params.get('vazar') === '1') window.__vazamento = [];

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
  }

  const feed = new WebSocket(`ws://${location.host}/feed`);
  feed.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.t !== 'q') return;
    if (window.__vazamento) window.__vazamento.push(new Array(25000).fill(1));
    if (atraso > 0) setTimeout(() => aplicar(msg.p), atraso);
    else aplicar(msg.p);
  });
  new WebSocket(`ws://${location.host}/chat`);

  document.getElementById('comprar').addEventListener('click', () => {
    fetch('/api/ordem', { method: 'POST' }).catch(() => {});
  });
})();
