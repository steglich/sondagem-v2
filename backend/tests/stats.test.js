import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, round } from '../lib/stats.js';

test('mediana com número ímpar de valores', () => {
  assert.equal(median([100, 300, 200]), 200);
});

test('mediana com número par de valores', () => {
  assert.equal(median([100, 200, 300, 400]), 250);
});

test('mediana ignora null', () => {
  assert.equal(median([100, null, 300, null, 200]), 200);
});

test('mediana de lista vazia é null', () => {
  assert.equal(median([]), null);
});

test('round arredonda para as casas pedidas', () => {
  assert.equal(round(1.2345, 2), 1.23);
});
