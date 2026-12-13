import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
  sim = await startSim();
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

async function runAndWait(body) {
  const res = await fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const limit = Date.now() + 60000;
  while (Date.now() < limit) {
    const run = await (await fetch(`${base}/api/runs/${id}`)).json();
    if (['done', 'failed', 'cancelled'].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('execução não terminou');
}

const reset = () => Object.keys(sim.hits).forEach((k) => { sim.hits[k] = 0; });

test('com bloqueio ligado, o POST de ordem não chega ao servidor', async () => {
  reset();
  const run = await runAndWait({ url: sim.url, scenarios: ['load'], loadRepeats: 1, blockWrites: true });
  assert.equal(run.status, 'done', run.error);
  assert.equal(sim.hits.ordem, 0);
  assert.ok(sim.hits.cotacoes >= 1);
  assert.ok(run.blockedWrites.count >= 2, `bloqueadas: ${run.blockedWrites.count}`);
  assert.ok(run.blockedWrites.requests.some((r) => r.method === 'POST' && r.url === `${sim.baseUrl}/api/ordem`));
  assert.ok(run.blockedWrites.requests.every((r) => !r.url.includes('?')));
  assert.ok(run.logs.some((l) => l.level === 'warn' && l.message.startsWith('Requisição de escrita bloqueada: POST')));
});

test('exceção libera só o padrão informado', async () => {
  reset();
  const run = await runAndWait({
    url: sim.url, scenarios: ['load'], loadRepeats: 1, blockWrites: true, allowWriteUrlPatterns: ['/api/consulta'],
  });
  assert.equal(run.status, 'done', run.error);
  assert.ok(sim.hits.consulta >= 1);
  assert.equal(sim.hits.ordem, 0);
});

test('com bloqueio desligado, nada é bloqueado', async () => {
  reset();
  const run = await runAndWait({ url: sim.url, scenarios: ['load'], loadRepeats: 1, blockWrites: false });
  assert.equal(run.status, 'done', run.error);
  assert.ok(sim.hits.ordem >= 1);
  assert.equal(run.blockedWrites.count, 0);
});
