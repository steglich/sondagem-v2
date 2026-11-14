import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFixtureServer } from './helpers/fixture-server.js';
import { linearSlope } from '../lib/stats.js';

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

async function waitFinished(id) {
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await (await fetch(`${base}/api/runs/${id}`)).json();
    if (run.status === 'done' || run.status === 'failed') return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Execução ${id} não terminou em 60 s.`);
}

async function expect400(body) {
  const res = await postRun(body);
  assert.equal(res.status, 400);
  const { error } = await res.json();
  assert.equal(typeof error, 'string');
  assert.ok(error.length > 0);
}

test('linearSlope com crescimento constante é 1', () => {
  const points = [10, 11, 12, 13, 14, 15].map((y, i) => ({ x: i + 1, y }));
  assert.equal(linearSlope(points), 1);
});

test('linearSlope com y constante é 0', () => {
  const points = [1, 2, 3, 4].map((x) => ({ x, y: 7 }));
  assert.equal(linearSlope(points), 0);
});

test('linearSlope com 1 ponto é null', () => {
  assert.equal(linearSlope([{ x: 1, y: 3 }]), null);
});

test('leak sem actionSelector devolve 400', async () => {
  await expect400({ url: fixture.url, scenarios: ['leak'] });
  await expect400({ url: fixture.url, scenarios: ['leak'], actionSelector: '   ' });
});

test('leakIterations 2, 51 e 4.5 devolvem 400', async () => {
  for (const leakIterations of [2, 51, 4.5]) {
    await expect400({ url: fixture.url, scenarios: ['leak'], actionSelector: '#acao', leakIterations });
  }
});

test('leakThresholdMB 0, -1 e "x" devolvem 400', async () => {
  for (const leakThresholdMB of [0, -1, 'x']) {
    await expect400({ url: fixture.url, scenarios: ['leak'], actionSelector: '#acao', leakThresholdMB });
  }
});

test('leak aplica os padrões', async () => {
  const res = await postRun({ url: `${fixture.baseUrl}/no-leak`, scenarios: ['leak'], actionSelector: '#acao', leakIterations: 3 });
  assert.equal(res.status, 201);
  const run = await res.json();
  assert.equal(run.config.leakThresholdMB, 0.1);
  assert.equal(run.config.actionSelector, '#acao');
  await waitFinished(run.id);
});

test('load sem actionSelector é aceito', async () => {
  const res = await postRun({ url: fixture.url, scenarios: ['load'], loadRepeats: 1 });
  assert.equal(res.status, 201);
  await waitFinished((await res.json()).id);
});

test('página que vaza recebe verdict suspect', async () => {
  await runner.whenIdle();
  const before = fixture.hits['/leak'] || 0;
  const res = await postRun({ url: `${fixture.baseUrl}/leak`, scenarios: ['leak'], actionSelector: '#acao', leakIterations: 6 });
  assert.equal(res.status, 201);
  const run = await waitFinished((await res.json()).id);
  assert.equal(run.status, 'done');
  const leak = run.results.leak;
  assert.equal(leak.samples.length, 6);
  leak.samples.forEach((s, i) => {
    assert.equal(s.iteration, i + 1);
    assert.equal(typeof s.heapMB, 'number');
  });
  assert.ok(leak.slopeMBPerIteration > 0.5, `inclinação ${leak.slopeMBPerIteration}`);
  assert.equal(leak.verdict, 'suspect');
  assert.equal(leak.thresholdMB, 0.1);
  assert.equal(leak.actionSelector, '#acao');
  assert.equal(fixture.hits['/leak'] - before, 1);
});

test('página que não vaza recebe verdict ok', async () => {
  const res = await postRun({ url: `${fixture.baseUrl}/no-leak`, scenarios: ['leak'], actionSelector: '#acao', leakIterations: 6 });
  const run = await waitFinished((await res.json()).id);
  assert.equal(run.status, 'done');
  assert.equal(run.results.leak.samples.length, 6);
  assert.equal(run.results.leak.verdict, 'ok');
});

test('seletor inexistente termina em failed citando o seletor', async () => {
  const res = await postRun({ url: `${fixture.baseUrl}/leak`, scenarios: ['leak'], actionSelector: '#nao-existe', leakIterations: 3 });
  const run = await waitFinished((await res.json()).id);
  assert.equal(run.status, 'failed');
  assert.ok(run.error.includes('#nao-existe'), run.error);
});
