import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSim } from '../../extension/sim/server.js';

process.env.SONDAGEM_LOGIN_HEADLESS = 'true';
process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');

const OBSERVE = { observeSeconds: 10, sampleIntervalSeconds: 2, firstQuoteTimeoutSeconds: 5 };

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

async function create(body) {
  const res = await fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
  return (await res.json()).id;
}

async function waitFor(id, predicate, timeoutMs = 120000) {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    const run = await getRun(id);
    if (predicate(run)) return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Execução ${id} não chegou ao estado esperado.`);
}

const runToEnd = async (body) => waitFor(await create(body), finished);
const value = (result, key) => result.summary.find((s) => s.key === key)?.value;

test('broker-startup mede a primeira cotação', async () => {
  const run = await runToEnd({
    url: sim.url, scenarios: ['broker-startup'],
    broker: { priceSelector: '#preco', wsUrlFilter: '/feed', repeats: 2, firstQuoteTimeoutSeconds: 5 },
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-startup'];
  assert.equal(r.table.rows.length, 2);
  assert.ok(value(r, 'firstQuoteMs') > 0);
  assert.ok(value(r, 'firstWsMessageMs') > 0);
});

test('broker-startup sem cotações falha citando o seletor e o pregão', async () => {
  sim.pause();
  try {
    const run = await runToEnd({
      url: sim.url, scenarios: ['broker-startup'],
      broker: { priceSelector: '#preco', repeats: 1, firstQuoteTimeoutSeconds: 5 },
    });
    assert.equal(run.status, 'failed');
    assert.ok(run.error.includes('#preco') && run.error.includes('pregão'), run.error);
  } finally {
    sim.resume();
  }
});

test('broker-streaming mede atualizações, latência e séries', async () => {
  const run = await runToEnd({ url: sim.url, scenarios: ['broker-streaming'], broker: { priceSelector: '#preco', ...OBSERVE } });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-streaming'];
  assert.ok(value(r, 'priceUpdates') > 0);
  assert.ok(value(r, 'wsMessages') > 0);
  assert.ok(value(r, 'latencyCount') > 0);
  assert.ok(value(r, 'latencyP50Ms') >= 0);
  assert.equal(r.series.find((s) => s.key === 'heapMB').points.length, 5);
  assert.equal(r.table, undefined);
});

test('broker-streaming com atraso de 50 ms mede a latência', async () => {
  const run = await runToEnd({
    url: `${sim.baseUrl}/?atraso=50`, scenarios: ['broker-streaming'], broker: { priceSelector: '#preco', ...OBSERVE },
  });
  assert.equal(run.status, 'done', run.error);
  assert.ok(value(run.results['broker-streaming'], 'latencyP50Ms') >= 40);
});

test('broker-streaming numa página que trava registra tarefas longas', async () => {
  const run = await runToEnd({
    url: `${sim.baseUrl}/?travar=1`, scenarios: ['broker-streaming'], broker: { priceSelector: '#preco', ...OBSERVE },
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-streaming'];
  assert.ok(value(r, 'longTaskCount') >= 3, `tarefas longas: ${value(r, 'longTaskCount')}`);
  assert.ok(value(r, 'longTaskMaxMs') >= 50);
});

test('broker-streaming com filtro /chat conta só o canal de chat', async () => {
  const run = await runToEnd({
    url: sim.url, scenarios: ['broker-streaming'], broker: { priceSelector: '#preco', wsUrlFilter: '/chat', ...OBSERVE },
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-streaming'];
  assert.ok(value(r, 'wsMessages') <= 15, `mensagens: ${value(r, 'wsMessages')}`);
  assert.ok(value(r, 'latencyCount') <= 15, `latências: ${value(r, 'latencyCount')}`);
});

test('broker-streaming com captureTrace traz a tabela e não grava trace', async () => {
  const run = await runToEnd({
    url: `${sim.baseUrl}/?travar=1`, scenarios: ['broker-streaming'],
    broker: { priceSelector: '#preco', captureTrace: true, ...OBSERVE },
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-streaming'];
  assert.ok(r.table, 'resultado sem tabela de tarefas por tipo');
  assert.deepEqual(r.table.columns.map((c) => c.label), ['Tipo', 'Tarefas', 'Tempo total (ms)']);
  const extra = readdirSync(process.env.SONDAGEM_DATA_DIR).filter((n) => !['runs', 'sessions'].includes(n));
  assert.deepEqual(extra, []);
});

test('broker-book mede a lista de negócios que cresce', async () => {
  const run = await runToEnd({
    url: `${sim.baseUrl}/?semLimite=1`, scenarios: ['broker-book'],
    broker: { bookSelector: '#book', tradesSelector: '#negocios', ...OBSERVE },
  });
  assert.equal(run.status, 'done', run.error);
  const r = run.results['broker-book'];
  assert.ok(value(r, 'tradesRowsEnd') > value(r, 'tradesRowsStart'));
  assert.ok(value(r, 'bookUpdates') > 0);
});

test('broker-book com livro inexistente falha citando o seletor', async () => {
  const run = await runToEnd({
    url: sim.url, scenarios: ['broker-book'], broker: { bookSelector: '#nao-existe', ...OBSERVE },
  });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('#nao-existe'), run.error);
});

test('broker-saved-session sem sessão falha pedindo "Exige login"', async () => {
  const run = await runToEnd({
    url: `${sim.baseUrl}/privado`, scenarios: ['broker-saved-session'],
    broker: { priceSelector: '#preco', repeats: 1, firstQuoteTimeoutSeconds: 5 },
  });
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('Exige login'), run.error);
});

test('broker-saved-session com sessão salva mede a tela utilizável', async () => {
  const loginId = await create({ url: `${sim.baseUrl}/privado`, requireLogin: true, scenarios: ['load'], loadRepeats: 1, blockWrites: true });
  await waitFor(loginId, (r) => r.status === 'waiting_login' || finished(r));
  assert.equal((await fetch(`${base}/api/runs/${loginId}/continue`, { method: 'POST' })).status, 204);
  assert.equal((await waitFor(loginId, finished)).status, 'done');

  const run = await runToEnd({
    url: `${sim.baseUrl}/privado`, scenarios: ['broker-saved-session'],
    broker: { priceSelector: '#preco', repeats: 2, firstQuoteTimeoutSeconds: 5 },
  });
  assert.equal(run.status, 'done', run.error);
  assert.ok(value(run.results['broker-saved-session'], 'usableMs') > 0);
});

test('cancelar broker-streaming durante a observação deixa resultado parcial', async () => {
  const id = await create({
    url: sim.url, scenarios: ['broker-streaming'],
    broker: { priceSelector: '#preco', observeSeconds: 60, sampleIntervalSeconds: 2, firstQuoteTimeoutSeconds: 5 },
  });
  await waitFor(id, (r) => (r.results['broker-streaming']?.series[0].points.length ?? 0) >= 1 || finished(r));
  assert.equal((await fetch(`${base}/api/runs/${id}/cancel`, { method: 'POST' })).status, 202);
  const run = await waitFor(id, finished, 30000);
  assert.equal(run.status, 'cancelled');
  const r = run.results['broker-streaming'];
  assert.equal(r.partial, true);
  assert.ok(r.series[0].points.length >= 1);
});

test('privacidade: nenhum arquivo de execução contém saldo ou CPF', async () => {
  await runner.whenIdle();
  const dir = join(process.env.SONDAGEM_DATA_DIR, 'runs');
  const files = readdirSync(dir).filter((n) => n.endsWith('.json'));
  assert.ok(files.length >= 10);
  for (const name of files) {
    const text = readFileSync(join(dir, name), 'utf8');
    assert.ok(!text.includes('SALDO-SECRETO-918273'), `${name} contém o saldo`);
    assert.ok(!text.includes('123.456.789-09'), `${name} contém o CPF`);
  }
});

test('somente leitura: o simulador nunca recebeu uma ordem', () => {
  assert.equal(sim.hits.ordem, 0);
});
