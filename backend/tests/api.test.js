import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFixtureServer } from './helpers/fixture-server.js';

process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');

let server;
let base;
let fixture;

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

function postRun(body) {
  return fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function getRun(id) {
  const res = await fetch(`${base}/api/runs/${id}`);
  return res.json();
}

async function waitFinished(id) {
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await getRun(id);
    if (run.status === 'done' || run.status === 'failed') return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Execução ${id} não terminou em 60 s.`);
}

let doneRun = null;

test('GET /api/runs sem execuções devolve []', async () => {
  const res = await fetch(`${base}/api/runs`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test('POST com JSON quebrado devolve 400', async () => {
  const res = await postRun('{url:');
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
  assert.ok(body.error.length > 0);
});

test('POST sem testes devolve 400', async () => {
  const res = await postRun({ url: fixture.url, scenarios: [] });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'Escolha pelo menos um teste.');
  assert.deepEqual(runner.listRuns(), []);
});

test('GET /api/runs/nao-existe devolve 404', async () => {
  const res = await fetch(`${base}/api/runs/nao-existe`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'Execução não encontrada.');
});

test('POST válido mede a página fixture até done', async () => {
  const res = await postRun({ url: fixture.url, scenarios: ['load'], loadRepeats: 2 });
  assert.equal(res.status, 201);
  const created = await res.json();
  for (const key of ['id', 'createdAt', 'url', 'requireLogin', 'scenarios', 'config', 'status', 'error', 'logs', 'results']) {
    assert.ok(key in created, `campo ${key} ausente`);
  }
  assert.ok(['queued', 'running'].includes(created.status));
  assert.deepEqual(created.config, { loadRepeats: 2, loginUrlPattern: null, blockWrites: false, allowWriteUrlPatterns: [] });

  const run = await waitFinished(created.id);
  assert.equal(run.status, 'done');
  assert.equal(run.error, null);
  const { samples, median } = run.results.load;
  assert.equal(samples.length, 2);
  samples.forEach((s, i) => {
    assert.equal(s.index, i + 1);
    assert.ok(s.ttfbMs > 0);
    assert.ok(s.loadMs > 0);
    assert.ok(s.ttfbMs <= s.loadMs);
    assert.ok(s.heapMB > 0);
    assert.ok(s.domNodes > 0);
  });
  for (const key of ['ttfbMs', 'domContentLoadedMs', 'loadMs', 'heapMB', 'domNodes']) {
    assert.equal(typeof median[key], 'number', `mediana de ${key}`);
  }
  // Cada medição usa contexto novo: o CSS é pedido de novo a cada vez.
  assert.equal(fixture.hits['/style.css'], 2);
  doneRun = run;
});

test('URL que não responde termina em failed com error', async () => {
  const res = await postRun({ url: 'http://127.0.0.1:1/', scenarios: ['load'], loadRepeats: 1 });
  assert.equal(res.status, 201);
  const run = await waitFinished((await res.json()).id);
  assert.equal(run.status, 'failed');
  assert.equal(typeof run.error, 'string');
  assert.ok(run.error.length > 0);
});

test('fila: a segunda execução espera em queued enquanto a primeira roda', async () => {
  const first = await (await postRun({ url: fixture.url, scenarios: ['load'], loadRepeats: 2 })).json();
  const second = await (await postRun({ url: fixture.url, scenarios: ['load'], loadRepeats: 1 })).json();
  const limit = Date.now() + 30000;
  let a = await getRun(first.id);
  while (a.status === 'queued' && Date.now() < limit) {
    await new Promise((r) => setTimeout(r, 50));
    a = await getRun(first.id);
  }
  assert.equal(a.status, 'running');
  assert.equal((await getRun(second.id)).status, 'queued');
  assert.equal((await waitFinished(first.id)).status, 'done');
  assert.equal((await waitFinished(second.id)).status, 'done');

  // Histórico: a mais recente primeiro.
  const list = await (await fetch(`${base}/api/runs`)).json();
  assert.equal(list[0].id, second.id);
  assert.equal(list[1].id, first.id);
  assert.deepEqual(Object.keys(list[0]).sort(), ['createdAt', 'id', 'scenarios', 'status', 'url']);
});

test('OPTIONS /api/runs com Origin localhost:4200 devolve CORS', async () => {
  const res = await fetch(`${base}/api/runs`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:4200',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:4200');
});

test('persistência: execução done continua igual após init()', async () => {
  assert.ok(doneRun, 'o teste da execução válida precisa ter rodado');
  await runner.whenIdle();
  runner.init();
  assert.deepEqual(await getRun(doneRun.id), doneRun);
});

test('execução em running gravada no disco vira failed após init()', async () => {
  await runner.whenIdle();
  const id = '00000000-0000-4000-8000-000000000001';
  const file = join(process.env.SONDAGEM_DATA_DIR, 'runs', `${id}.json`);
  writeFileSync(file, JSON.stringify({
    id,
    createdAt: new Date().toISOString(),
    url: fixture.url,
    requireLogin: false,
    scenarios: ['load'],
    config: { loadRepeats: 1 },
    status: 'running',
    error: null,
    logs: [],
    results: {},
  }));
  runner.init();
  const run = await getRun(id);
  assert.equal(run.status, 'failed');
  assert.equal(run.error, 'O servidor foi reiniciado durante a execução.');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).status, 'failed');
});
