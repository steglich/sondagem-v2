import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFixtureServer } from './helpers/fixture-server.js';

process.env.SONDAGEM_LOGIN_HEADLESS = 'true';
process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');

let server;
let base;
let fixture;
let sessionFile;
let doneRunId;

before(async () => {
  runner.init();
  fixture = await startFixtureServer();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const fixturePort = new URL(fixture.baseUrl).port;
  sessionFile = join(process.env.SONDAGEM_DATA_DIR, 'sessions', `127.0.0.1_${fixturePort}.json`);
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

function postContinue(id) {
  return fetch(`${base}/api/runs/${id}/continue`, { method: 'POST' });
}

async function getRun(id) {
  return (await fetch(`${base}/api/runs/${id}`)).json();
}

// Consulta a execução até `predicate` ser verdadeiro; guarda todos os status vistos.
async function waitFor(id, predicate, seen = new Set()) {
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await getRun(id);
    seen.add(run.status);
    if (predicate(run)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Execução ${id} não chegou ao estado esperado em 60 s.`);
}

const finished = (run) => run.status === 'done' || run.status === 'failed';

test('fluxo completo de login salva a sessão e mede a área logada', async () => {
  const res = await postRun({ url: `${fixture.baseUrl}/app`, requireLogin: true, scenarios: ['load'], loadRepeats: 2 });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const waiting = await waitFor(id, (r) => r.status === 'waiting_login' || finished(r));
  assert.equal(waiting.status, 'waiting_login');
  assert.ok(waiting.logs.some((l) => l.message.startsWith('Aguardando login')));

  const cont = await postContinue(id);
  assert.equal(cont.status, 204);
  const run = await waitFor(id, finished);
  assert.equal(run.status, 'done', run.error);
  assert.ok(existsSync(sessionFile), 'arquivo de sessão não foi criado');
  assert.equal(fixture.hits['/app#logado'], 2);
  doneRunId = id;
});

test('sessão salva é reaproveitada sem requireLogin', async () => {
  const before = fixture.hits['/app#logado'];
  const res = await postRun({ url: `${fixture.baseUrl}/app`, scenarios: ['load'], loadRepeats: 1 });
  const { id } = await res.json();
  const seen = new Set();
  const run = await waitFor(id, finished, seen);
  assert.equal(run.status, 'done', run.error);
  assert.ok(!seen.has('waiting_login'));
  assert.equal(fixture.hits['/app#logado'], before + 1);
});

test('continue numa execução que não aguarda login devolve 409', async () => {
  const res = await postContinue(doneRunId);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'A execução não está aguardando login.');
});

test('continue com id desconhecido devolve 404', async () => {
  const res = await postContinue('nao-existe');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'Execução não encontrada.');
});

test('tempo de login esgotado falha e preserva a sessão anterior', async () => {
  await runner.whenIdle();
  const previous = readFileSync(sessionFile, 'utf8');
  process.env.SONDAGEM_LOGIN_TIMEOUT_MS = '500';
  try {
    const res = await postRun({ url: `${fixture.baseUrl}/app`, requireLogin: true, scenarios: ['load'], loadRepeats: 1 });
    const run = await waitFor((await res.json()).id, finished);
    assert.equal(run.status, 'failed');
    assert.equal(run.error, 'Tempo de login esgotado.');
    assert.equal(readFileSync(sessionFile, 'utf8'), previous);
  } finally {
    delete process.env.SONDAGEM_LOGIN_TIMEOUT_MS;
  }
});
