import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
let painel;

before(async () => {
  runner.init();
  fixture = await startFixtureServer();
  painel = `${fixture.baseUrl}/painel`;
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

const getRun = async (id) => (await fetch(`${base}/api/runs/${id}`)).json();
const postContinue = (id) => fetch(`${base}/api/runs/${id}/continue`, { method: 'POST' });
const finished = (run) => ['done', 'failed', 'cancelled'].includes(run.status);

// Acompanha a execução até terminar; confirma o login sempre que ela pedir.
// Devolve a execução final e quantas vezes ela passou por waiting_login.
async function runWithLogin(body, { confirm = true } = {}) {
  const res = await postRun(body);
  assert.equal(res.status, 201);
  const { id } = await res.json();
  let logins = 0;
  let waiting = false;
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await getRun(id);
    if (finished(run)) return { run, logins };
    if (run.status === 'waiting_login' && !waiting) {
      waiting = true;
      logins++;
      if (confirm) assert.equal((await postContinue(id)).status, 204);
    } else if (run.status !== 'waiting_login') {
      waiting = false;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Execução ${id} não terminou em 60 s.`);
}

test('preparação: login inicial salva a sessão', async () => {
  const { run, logins } = await runWithLogin({ url: painel, requireLogin: true, scenarios: ['load'], loadRepeats: 1 });
  assert.equal(run.status, 'done', run.error);
  assert.equal(logins, 1);
});

test('sessão expirada detectada pelo padrão de URL é refeita', async () => {
  fixture.state.validToken = '2';
  const { run, logins } = await runWithLogin({
    url: painel, scenarios: ['load'], loadRepeats: 2, loginUrlPattern: '/entrar',
  });
  assert.equal(run.status, 'done', run.error);
  assert.equal(logins, 1);
  assert.equal(run.results.load.samples.length, 2);
  assert.ok(run.logs.some((l) => l.level === 'warn' && l.message.includes('Sessão expirada')));
});

test('sessão expirada detectada pelo campo de senha, sem padrão', async () => {
  fixture.state.validToken = '3';
  const { run, logins } = await runWithLogin({ url: painel, scenarios: ['load'], loadRepeats: 1 });
  assert.equal(run.status, 'done', run.error);
  assert.equal(logins, 1);
});

test('reautenticação que não é confirmada termina em failed', async () => {
  fixture.state.validToken = '4';
  process.env.SONDAGEM_LOGIN_TIMEOUT_MS = '500';
  try {
    const { run } = await runWithLogin({ url: painel, scenarios: ['load'], loadRepeats: 1 }, { confirm: false });
    assert.equal(run.status, 'failed');
    assert.ok(run.error.startsWith('Sessão expirada'), run.error);
  } finally {
    delete process.env.SONDAGEM_LOGIN_TIMEOUT_MS;
  }
});

test('vazamento recomeça do zero após reautenticar', async () => {
  fixture.state.validToken = '5';
  const { run, logins } = await runWithLogin({
    url: painel, scenarios: ['leak'], actionSelector: '#acao', leakIterations: 3,
  });
  assert.equal(run.status, 'done', run.error);
  assert.equal(logins, 1);
  assert.equal(run.results.leak.samples.length, 3);
});

test('página pública com campo de senha não dispara reautenticação', async () => {
  const other = await startFixtureServer();
  try {
    const { run, logins } = await runWithLogin({ url: `${other.baseUrl}/entrar`, scenarios: ['load'], loadRepeats: 1 });
    assert.equal(run.status, 'done', run.error);
    assert.equal(logins, 0);
  } finally {
    await other.close();
  }
});

test('loginUrlPattern numérico devolve 400', async () => {
  const res = await postRun({ url: painel, scenarios: ['load'], loginUrlPattern: 123 });
  assert.equal(res.status, 400);
  assert.equal(typeof (await res.json()).error, 'string');
});
