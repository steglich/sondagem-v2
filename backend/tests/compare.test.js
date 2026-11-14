import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFixtureServer } from './helpers/fixture-server.js';
import { compareRuns } from '../lib/compare.js';

process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');

const MEDIAN = { ttfbMs: 100, fcpMs: 200, domContentLoadedMs: 300, loadMs: 1000, heapMB: 2, domNodes: 50 };

// Execução mínima para testar a função pura.
function fakeRun({ scenarios = ['load'], config = { loadRepeats: 3 }, loadMs = 1000, slope } = {}) {
  const results = {};
  if (scenarios.includes('load')) results.load = { samples: [], median: { ...MEDIAN, loadMs } };
  if (scenarios.includes('leak')) {
    results.leak = { actionSelector: '#a', samples: [], slopeMBPerIteration: slope, thresholdMB: 0.1, verdict: 'ok' };
  }
  return { id: 'x', url: 'https://exemplo.com/', scenarios, config, status: 'done', results };
}

test('variação positiva de loadMs', () => {
  const r = compareRuns(fakeRun({ loadMs: 1000 }), fakeRun({ loadMs: 1200 }));
  assert.deepEqual(r.diff.load.loadMs, { a: 1000, b: 1200, deltaPct: 20 });
});

test('variação negativa de loadMs', () => {
  const r = compareRuns(fakeRun({ loadMs: 1000 }), fakeRun({ loadMs: 800 }));
  assert.equal(r.diff.load.loadMs.deltaPct, -20);
});

test('A com valor zero dá variação null', () => {
  const r = compareRuns(fakeRun({ loadMs: 0 }), fakeRun({ loadMs: 800 }));
  assert.equal(r.diff.load.loadMs.deltaPct, null);
});

test('diferença das inclinações', () => {
  const cfg = { leakIterations: 10, actionSelector: '#a', leakThresholdMB: 0.1 };
  const r = compareRuns(
    fakeRun({ scenarios: ['leak'], config: cfg, slope: 0.02 }),
    fakeRun({ scenarios: ['leak'], config: cfg, slope: 0.35 }),
  );
  assert.equal(r.diff.leak.slopeDeltaMBPerIteration, 0.33);
  assert.equal(r.diff.load, null);
});

test('mesma configuração não gera aviso', () => {
  assert.deepEqual(compareRuns(fakeRun(), fakeRun()).warnings, []);
});

test('limites diferentes geram um aviso citando o limite', () => {
  const base = { leakIterations: 10, actionSelector: '#a' };
  const r = compareRuns(
    fakeRun({ scenarios: ['leak'], config: { ...base, leakThresholdMB: 0.1 }, slope: 0.01 }),
    fakeRun({ scenarios: ['leak'], config: { ...base, leakThresholdMB: 0.5 }, slope: 0.01 }),
  );
  assert.equal(r.warnings.length, 1);
  assert.ok(r.warnings[0].includes('limite'), r.warnings[0]);
  assert.ok(r.warnings[0].includes('0.1') && r.warnings[0].includes('0.5'), r.warnings[0]);
});

test('só A tem carregamento: diff.load null e aviso de testes diferentes', () => {
  const r = compareRuns(
    fakeRun({ scenarios: ['load'] }),
    fakeRun({ scenarios: ['leak'], config: { leakIterations: 10, actionSelector: '#a', leakThresholdMB: 0.1 }, slope: 0.01 }),
  );
  assert.equal(r.diff.load, null);
  assert.ok(r.warnings.some((w) => w.startsWith('Os testes escolhidos são diferentes')));
});

// --- Rota ---

let server;
let base;
let fixture;
const ids = {};

before(async () => {
  runner.init();
  fixture = await startFixtureServer();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await runner.whenIdle();
  await new Promise((resolve) => server.close(resolve));
  await fixture.close();
});

async function createAndWait(body) {
  const res = await fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const { id } = await res.json();
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await (await fetch(`${base}/api/runs/${id}`)).json();
    if (['done', 'failed', 'cancelled'].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('execução não terminou');
}

const compare = (query) => fetch(`${base}/api/runs/compare?${query}`);

test('rota: preparar execuções', async () => {
  ids.a = (await createAndWait({ url: fixture.url, scenarios: ['load'], loadRepeats: 1 })).id;
  ids.b = (await createAndWait({ url: fixture.url, scenarios: ['load'], loadRepeats: 1 })).id;
  ids.other = (await createAndWait({ url: `${fixture.baseUrl}/no-leak`, scenarios: ['load'], loadRepeats: 1 })).id;
  const failed = await createAndWait({ url: 'http://127.0.0.1:1/', scenarios: ['load'], loadRepeats: 1 });
  assert.equal(failed.status, 'failed');
  ids.failed = failed.id;
});

test('rota: sem b devolve 400', async () => {
  const res = await compare(`a=${ids.a}`);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'Informe os parâmetros a e b.');
});

test('rota: a igual a b devolve 400', async () => {
  const res = await compare(`a=${ids.a}&b=${ids.a}`);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'Escolha duas execuções diferentes.');
});

test('rota: id inexistente devolve 404', async () => {
  const res = await compare(`a=${ids.a}&b=nao-existe`);
  assert.equal(res.status, 404);
});

test('rota: execução failed devolve 409', async () => {
  const res = await compare(`a=${ids.a}&b=${ids.failed}`);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'Só é possível comparar execuções concluídas.');
});

test('rota: URLs diferentes devolvem 400', async () => {
  const res = await compare(`a=${ids.a}&b=${ids.other}`);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'As execuções são de URLs diferentes.');
});

test('rota: duas execuções done da mesma URL devolvem 200', async () => {
  const res = await compare(`a=${ids.a}&b=${ids.b}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.a.id, ids.a);
  assert.equal(body.b.id, ids.b);
  assert.ok(body.diff.load);
  assert.equal(body.diff.leak, null);
  assert.deepEqual(body.warnings, []);
});
