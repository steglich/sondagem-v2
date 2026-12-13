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
  assert.deepEqual(a, { type: 'sample', t: 1, heapUsedMB: null, heapTotalMB: null, nodes: null, layoutCount: null, recalcStyleCount: null });
});

test('entrada que não é lista não quebra', () => {
  assert.equal(montarAmostra(undefined, 5).nodes, null);
  assert.equal(montarAmostra(null, 5).heapUsedMB, null);
});
