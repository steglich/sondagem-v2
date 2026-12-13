import test from 'node:test';
import assert from 'node:assert/strict';
import { montarAmostra } from '../lib/metrics.js';

const metricas = [
  { name: 'JSHeapUsedSize', value: 88_246_067.2 },
  { name: 'JSHeapTotalSize', value: 125_829_120 },
  { name: 'Nodes', value: 4310 },
  { name: 'LayoutCount', value: 812 },
  { name: 'RecalcStyleCount', value: 790 },
  { name: 'TaskDuration', value: 3.2 },
];

test('converte bytes em MB e mantém as contagens', () => {
  const a = montarAmostra(metricas, 15230.5);
  assert.equal(a.type, 'sample');
  assert.equal(a.t, 15230.5);
  assert.ok(Math.abs(a.heapUsedMB - 84.16) < 0.01);
  assert.equal(a.heapTotalMB, 120);
  assert.equal(a.nodes, 4310);
  assert.equal(a.layoutCount, 812);
  assert.equal(a.recalcStyleCount, 790);
});

test('métrica ausente, negativa, não finita ou fracionária (contagem) vira nula', () => {
  const a = montarAmostra([
    { name: 'JSHeapUsedSize', value: -1 },
    { name: 'JSHeapTotalSize', value: Infinity },
    { name: 'Nodes', value: 10.5 },
    { name: 'LayoutCount', value: 'x' },
  ], 1);
  assert.deepEqual(a, {
    type: 'sample', t: 1, heapUsedMB: null, heapTotalMB: null, nodes: null, layoutCount: null, recalcStyleCount: null,
    longTasks: null, frames: null, ws: null, price: null, latency: null, watchers: null,
  });
});

test('entrada que não é lista não quebra', () => {
  assert.equal(montarAmostra(undefined, 5).nodes, null);
  assert.equal(montarAmostra(null, 5).heapUsedMB, null);
});

// ---- campos que vêm da página (a janela de takeWindow)

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const completa = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'protocol', 'batch.json'), 'utf8'))
  .valid.find((c) => c.name === 'amostra completa').message.events[0];

const janela = () => ({
  nowMs: 99999,
  ws: { messages: 42, firstMessageMs: 10, opens: 1, closes: 0 },
  price: { updates: 4, firstUpdateMs: 12 },
  latency: { count: 4, p50: 38, p95: 61, max: 61 },
  longTasks: { count: 2, totalMs: 140, maxMs: 96 },
  frames: { total: 58, dropped: 3, maxGapMs: 74 },
  watchers: { list: { updates: 6, rows: 120 } },
});

const chaves = (o) => Object.keys(o).sort();

test('as chaves da amostra completa são exatamente as da fixture do protocolo', () => {
  const a = montarAmostra(metricas, 15230.5, janela());
  assert.deepEqual(chaves(a), chaves(completa));
  for (const grupo of ['longTasks', 'frames', 'ws', 'price', 'latency']) {
    assert.deepEqual(chaves(a[grupo]), chaves(completa[grupo]), grupo);
  }
  assert.deepEqual(chaves(a.watchers), ['list']);
  assert.deepEqual(chaves(a.watchers.list), chaves(completa.watchers.list));
  assert.deepEqual(a.ws, { messages: 42, opens: 1, closes: 0 });
  assert.deepEqual(a.price, { updates: 4 });
});

test('sem a página (janela nula) os grupos vão nulos e a amostra continua válida', () => {
  const a = montarAmostra(metricas, 1, null);
  assert.equal(a.ws, null);
  assert.equal(a.watchers, null);
  assert.equal(a.nodes, 4310);
});

test('chaves extras, textos e números ruins não passam da janela para o evento', () => {
  const j = janela();
  j.ws.cpf = '123.456.789-09';
  j.ws.messages = '123.456.789-09'; // texto num campo numérico: o grupo inteiro cai
  j.price.saldo = 'R$ 98.765,43';
  j.latency.p95 = NaN;
  j.longTasks.totalMs = -5;
  j.frames.total = 1.5;
  j.watchers = { list: { updates: 1, rows: null }, outro: { updates: 1, rows: 1 } };
  j.extra = { qualquer: 'coisa' };
  const a = montarAmostra(metricas, 1, j);
  const json = JSON.stringify(a);
  for (const segredo of ['123.456.789-09', 'R$ 98.765', 'saldo', 'cpf', 'outro', 'qualquer', 'firstMessageMs', 'nowMs']) {
    assert.ok(!json.includes(segredo), `vazou ${segredo}: ${json}`);
  }
  assert.equal(a.ws, null);
  assert.deepEqual(a.price, { updates: 4 });
  assert.equal(a.latency, null, 'NaN num campo derruba o grupo (p95 nulo é aceito, NaN não)');
  assert.equal(a.longTasks, null);
  assert.equal(a.frames, null);
  assert.equal(a.watchers, null, 'sem `rows` inteiro o vigia não entra');
});

test('percentis nulos (sem latências na janela) são aceitos', () => {
  const j = janela();
  j.latency = { count: 0, p50: null, p95: null, max: null };
  assert.deepEqual(montarAmostra(metricas, 1, j).latency, { count: 0, p50: null, p95: null, max: null });
});

test('janela que não é objeto não quebra', () => {
  for (const j of ['texto', 42, [], undefined]) assert.equal(montarAmostra(metricas, 1, j).ws, null);
});
