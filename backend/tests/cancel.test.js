import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFixtureServer } from './helpers/fixture-server.js';
import { CancelledError, sleep } from '../lib/abort.js';

process.env.SONDAGEM_LOGIN_HEADLESS = 'true';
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
    body: JSON.stringify(body),
  });
}

const post = (id, action) => fetch(`${base}/api/runs/${id}/${action}`, { method: 'POST' });
const getRun = async (id) => (await fetch(`${base}/api/runs/${id}`)).json();

async function waitFor(id, predicate) {
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await getRun(id);
    if (predicate(run)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Execução ${id} não chegou ao estado esperado em 60 s.`);
}

const finished = (run) => ['done', 'failed', 'cancelled'].includes(run.status);

test('sleep sem abort resolve', async () => {
  await sleep(50, new AbortController().signal);
});

test('sleep com abort rejeita com CancelledError rapidamente', async () => {
  const controller = new AbortController();
  const start = Date.now();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(sleep(5000, controller.signal), CancelledError);
  assert.ok(Date.now() - start < 1000);
});

test('cancel de id inexistente devolve 404', async () => {
  const res = await post('nao-existe', 'cancel');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'Execução não encontrada.');
});

let cancelledId;

test('cancelar durante o carregamento deixa resultado parcial', async () => {
  const { id } = await (await postRun({ url: `${fixture.baseUrl}/lento`, scenarios: ['load'], loadRepeats: 10 })).json();
  await waitFor(id, (r) => (r.results.load?.samples.length ?? 0) >= 1 || finished(r));
  const res = await post(id, 'cancel');
  assert.equal(res.status, 202);
  const run = await waitFor(id, finished);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.error, null);
  const n = run.results.load.samples.length;
  assert.ok(n >= 1 && n < 10, `amostras: ${n}`);
  assert.equal(run.results.load.partial, true);
  assert.ok(run.logs.some((l) => l.message === 'Execução cancelada.'));
  cancelledId = id;
});

test('cancel de execução já cancelada devolve 409', async () => {
  const res = await post(cancelledId, 'cancel');
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'A execução já terminou.');
});

test('cancelar na fila não deixa a execução começar', async () => {
  await runner.whenIdle();
  const first = await (await postRun({ url: `${fixture.baseUrl}/lento`, scenarios: ['load'], loadRepeats: 2 })).json();
  const second = await (await postRun({ url: `${fixture.baseUrl}/lento`, scenarios: ['load'], loadRepeats: 1 })).json();
  assert.equal((await getRun(second.id)).status, 'queued');
  const res = await post(second.id, 'cancel');
  assert.equal(res.status, 202);
  assert.equal((await res.json()).status, 'cancelled');
  assert.equal((await waitFor(first.id, finished)).status, 'done');
  await runner.whenIdle();
  const run = await getRun(second.id);
  assert.equal(run.status, 'cancelled');
  assert.ok(!run.logs.some((l) => l.message === 'Execução iniciada.'));
});

test('cancelar durante o login preserva a sessão anterior', async () => {
  await runner.whenIdle();
  // Login completo para ter uma sessão salva.
  const login = await (await postRun({ url: `${fixture.baseUrl}/painel`, requireLogin: true, scenarios: ['load'], loadRepeats: 1 })).json();
  await waitFor(login.id, (r) => r.status === 'waiting_login');
  assert.equal((await post(login.id, 'continue')).status, 204);
  assert.equal((await waitFor(login.id, finished)).status, 'done');
  const sessionFile = join(process.env.SONDAGEM_DATA_DIR, 'sessions', `127.0.0.1_${new URL(fixture.baseUrl).port}.json`);
  const previous = readFileSync(sessionFile, 'utf8');

  const { id } = await (await postRun({ url: `${fixture.baseUrl}/painel`, requireLogin: true, scenarios: ['load'], loadRepeats: 1 })).json();
  await waitFor(id, (r) => r.status === 'waiting_login');
  assert.equal((await post(id, 'cancel')).status, 202);
  const run = await waitFor(id, finished);
  assert.equal(run.status, 'cancelled');
  assert.equal(readFileSync(sessionFile, 'utf8'), previous);
});
