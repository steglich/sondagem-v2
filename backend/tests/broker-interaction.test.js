import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSim } from '../../extension/sim/server.js';

process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');

let server;
let base;
let sim;

before(async () => {
  runner.init();
  sim = await startSim({ tickMs: 100 });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await runner.whenIdle();
  await new Promise((resolve) => server.close(resolve));
  await sim.close();
});

const getRun = async (id) => (await fetch(`${base}/api/runs/${id}`)).json();
const finished = (run) => ['done', 'failed', 'cancelled'].includes(run.status);

function post(body) {
  return fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function create(body) {
  const res = await post(body);
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
  return (await res.json()).id;
}

async function waitFor(id, predicate, timeoutMs = 180000) {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    const run = await getRun(id);
    if (predicate(run)) return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Execução ${id} não chegou ao estado esperado.`);
}

// Cria uma execução de um cenário de interação no simulador e espera terminar.
async function runScenario(scenario, broker, path = '/') {
  const id = await create({
    url: `${sim.baseUrl}${path}`,
    scenarios: [scenario],
    broker: { iterations: 4, firstQuoteTimeoutSeconds: 5, ...broker },
  });
  return waitFor(id, finished);
}

const value = (result, key) => result.summary.find((s) => s.key === key)?.value;

// --- Casos dos cenários (acrescentados a cada grupo de tarefas) ---

const TICKER = { tickerSelector: '.ticker', chartSelector: '#grafico', symbolSelector: '#ativo' };

test('troca de ativos', async () => {
  const run = await runScenario('broker-ticker-switch', TICKER);
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-ticker-switch'];
  assert.equal(r.table.rows.length, 4);
  const med = value(r, 'switchMedianMs');
  assert.ok(med >= 25 && med < 500, `mediana: ${med}`);
  assert.equal(r.verdict, 'ok');
  assert.equal(r.series[0].points.length, 4);
});

test('troca com vazamento', async () => {
  const run = await runScenario('broker-ticker-switch', { ...TICKER, iterations: 6 }, '/?vazarTroca=1');
  assert.equal(run.status, 'done', run.error);
  assert.equal(run.results['broker-ticker-switch'].verdict, 'suspect');
});

test('só um ativo', async () => {
  const run = await runScenario('broker-ticker-switch', { ...TICKER, tickerSelector: '#ativo' });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('pelo menos 2'), run.error);
});

test('área errada', async () => {
  const run = await runScenario('broker-ticker-switch', { ...TICKER, chartSelector: '#saldo' });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('#saldo'), run.error);
});

test('cancelar troca de ativos no meio das repetições', async () => {
  const id = await create({
    url: sim.url, scenarios: ['broker-ticker-switch'], broker: { ...TICKER, iterations: 30 },
  });
  await waitFor(id, (r) => (r.results['broker-ticker-switch']?.table.rows.length ?? 0) >= 3 || finished(r));
  assert.equal((await fetch(`${base}/api/runs/${id}/cancel`, { method: 'POST' })).status, 202);
  const run = await waitFor(id, finished, 30000);
  assert.equal(run.status, 'cancelled');
  const r = run.results['broker-ticker-switch'];
  assert.equal(r.partial, true);
  assert.ok(r.table.rows.length >= 3 && r.table.rows.length < 30, `linhas: ${r.table.rows.length}`);
});

test('intervalo do gráfico', async () => {
  const run = await runScenario('broker-chart-interval', {
    intervalSelectors: ['.intervalo[data-i="1m"]', '.intervalo[data-i="5m"]', '.intervalo[data-i="1d"]'],
    chartSelector: '#grafico',
    iterations: 6,
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-chart-interval'];
  assert.equal(r.table.rows.length, 6);
  assert.ok(value(r, 'redrawMedianMs') > 0);
});

test('busca', async () => {
  const run = await runScenario('broker-search', {
    searchInputSelector: '#busca', searchQuery: 'PETR', suggestionsSelector: '#sugestoes',
    suggestionItemSelector: '.sugestao', iterations: 3,
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-search'];
  assert.equal(value(r, 'keysMeasured'), 12);
  assert.ok(value(r, 'keyDelayMedianMs') >= 30, `mediana: ${value(r, 'keyDelayMedianMs')}`);
});

test('busca em campo de senha', async () => {
  const run = await runScenario('broker-search', {
    searchInputSelector: '#senha', searchQuery: 'PETR', suggestionsSelector: '#sugestoes',
  });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('senha'), run.error);
});

test('favoritos', async () => {
  const run = await runScenario('broker-favorites', {
    favoriteAddSelector: '#fav-add', favoriteRemoveSelector: '#fav-rem', favoritesListSelector: '#favoritos',
  });
  assert.equal(run.status, 'done', run.error);
  assert.ok(value(run.results['broker-favorites'], 'addMedianMs') > 0);
  assert.equal(sim.hits.favorito, 0);
  assert.ok(run.blockedWrites.count >= 4, `bloqueadas: ${run.blockedWrites.count}`);
});

test('navegação', async () => {
  const run = await runScenario('broker-navigation', {
    screenSelectors: ['.menu-item[data-t="cotacoes"]', '.menu-item[data-t="noticias"]', '.menu-item[data-t="carteira"]'],
    contentSelector: '#conteudo',
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-navigation'];
  assert.equal(r.table.rows.length, 4);
  assert.ok(value(r, 'screenMedianMs') >= 20, `mediana: ${value(r, 'screenMedianMs')}`);
});

const DETAILS = { detailsOpenSelector: '#abrir-detalhe', detailsCloseSelector: '#fechar-detalhe', detailsSelector: '#detalhe' };

test('detalhes', async () => {
  const run = await runScenario('broker-details', DETAILS);
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-details'];
  assert.ok(value(r, 'openMedianMs') > 0);
  assert.ok(value(r, 'closeMedianMs') > 0);
});

test('clique seguro recusa botão de ordem', async () => {
  const run = await runScenario('broker-details', { ...DETAILS, detailsOpenSelector: '#comprar' });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('ação de conta'), run.error);
});

test('clique seguro recusa botão em formulário de senha', async () => {
  const run = await runScenario('broker-details', { ...DETAILS, detailsOpenSelector: '#alterar' });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('ação de conta'), run.error);
});

test('lista grande', async () => {
  const run = await runScenario('broker-big-list', { listSelector: '#lista-grande', scrollSteps: 10 });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-big-list'];
  assert.ok(value(r, 'framesTotal') > 0);
  assert.equal(value(r, 'rowsStart'), 5000);
  assert.equal(r.series[0].points.length, 2);
});

test('ordenação e filtro', async () => {
  const run = await runScenario('broker-sort-filter', {
    sortSelectors: ['.ordenar[data-c="0"]', '.ordenar[data-c="1"]'], tableSelector: '#tabela',
    filterInputSelector: '#filtro', filterText: 'PETR',
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-sort-filter'];
  assert.ok(value(r, 'sortMedianMs') > 0);
  assert.ok(value(r, 'filterMedianMs') > 0);
});

const NETWORK = { priceSelector: '#preco', wsUrlFilter: '/feed', offlineSeconds: 2, repeats: 2, errorSelector: '#erro-conexao' };

test('rede: a aplicação reconecta', async () => {
  const run = await runScenario('broker-network-drop', NETWORK);
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-network-drop'];
  assert.equal(value(r, 'recoveredCount'), 2);
  assert.ok(value(r, 'recoveryMedianMs') > 0);
  assert.equal(value(r, 'errorShownCount'), 2);
  for (const row of r.table.rows) assert.equal(row.updatesDuringDrop, 0, `atualizações durante a queda: ${row.updatesDuringDrop}`);
});

test('rede: a aplicação não reconecta', async () => {
  const run = await runScenario('broker-network-drop', NETWORK, '/?semReconexao=1');
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-network-drop'];
  assert.equal(value(r, 'recoveredCount'), 0);
  assert.equal(r.table.rows.length, 1);
  assert.ok(run.logs.some((l) => l.level === 'warn' && l.message.startsWith('Os dados não voltaram')));
});

test('redimensionamento', async () => {
  const run = await runScenario('broker-resize', {});
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-resize'];
  assert.equal(r.table.rows.length, 4);
  assert.ok(value(r, 'reflowMedianMs') > 0);
  assert.deepEqual(r.table.rows.map((row) => row.viewport), ['768x1024', '1366x768', '768x1024', '1366x768']);
});

test('validação dos campos de interação', async () => {
  const cases = [
    { scenarios: ['broker-ticker-switch'], broker: { tickerSelector: '.ticker' } },
    { scenarios: ['broker-chart-interval'], broker: { intervalSelectors: ['.a'], chartSelector: '#g' } },
    { scenarios: ['broker-resize'], broker: { viewports: ['grande'] } },
  ];
  for (const body of cases) {
    const res = await post({ url: sim.url, ...body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

// --- Casos finais ---

test('privacidade: nenhum arquivo de execução contém saldo ou CPF', async () => {
  await runner.whenIdle();
  const dir = join(process.env.SONDAGEM_DATA_DIR, 'runs');
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    const text = readFileSync(join(dir, name), 'utf8');
    assert.ok(!text.includes('SALDO-SECRETO-918273'), `${name} contém o saldo`);
    assert.ok(!text.includes('123.456.789-09'), `${name} contém o CPF`);
  }
});

test('somente leitura: o simulador nunca recebeu uma ordem', () => {
  assert.equal(sim.hits.ordem, 0);
});
