import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokerConfig } from '../scenarios/broker/fields.js';
import { validateRunRequest } from '../lib/validation.js';

const URL_OK = 'http://localhost:4300/';

test('campo obrigatório ausente gera erro com o rótulo', () => {
  const r = brokerConfig({}, ['priceSelector']);
  assert.ok(r.error.includes('o seletor do elemento de preço'), r.error);
});

test('padrões são aplicados', () => {
  const r = brokerConfig(
    { broker: { priceSelector: '#preco' } },
    ['priceSelector'],
    ['observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds', 'repeats', 'rowSelector', 'captureTrace'],
  );
  assert.deepEqual(r.config.broker, {
    priceSelector: '#preco',
    observeSeconds: 120,
    sampleIntervalSeconds: 10,
    firstQuoteTimeoutSeconds: 30,
    repeats: 3,
    rowSelector: 'tr',
    captureTrace: false,
  });
});

test('observeSeconds 5 e 301 são recusados', () => {
  for (const observeSeconds of [5, 301]) {
    const r = brokerConfig({ broker: { priceSelector: '#p', observeSeconds } }, ['priceSelector'], ['observeSeconds']);
    assert.ok(r.error, `observeSeconds ${observeSeconds}`);
  }
});

test('broker que não é objeto é recusado', () => {
  assert.equal(brokerConfig({ broker: 'x' }, ['priceSelector']).error, 'O campo broker deve ser um objeto.');
});

test('dois cenários de home broker mesclam os campos', () => {
  const r = validateRunRequest({
    url: URL_OK,
    scenarios: ['broker-streaming', 'broker-book'],
    broker: { priceSelector: '#preco', bookSelector: '#book', observeSeconds: 10 },
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.config.broker.priceSelector, '#preco');
  assert.equal(r.value.config.broker.bookSelector, '#book');
  assert.equal(r.value.config.broker.observeSeconds, 10);
});

test('blockWrites padrão: true com home broker, false só com load', () => {
  const broker = validateRunRequest({ url: URL_OK, scenarios: ['broker-startup'], broker: { priceSelector: '#p' } });
  assert.equal(broker.value.config.blockWrites, true);
  const load = validateRunRequest({ url: URL_OK, scenarios: ['load'] });
  assert.equal(load.value.config.blockWrites, false);
});

test('allowWriteUrlPatterns como texto é recusado', () => {
  const r = validateRunRequest({ url: URL_OK, scenarios: ['load'], allowWriteUrlPatterns: '/x' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'allowWriteUrlPatterns deve ser uma lista de até 20 textos de até 200 caracteres.');
});

test('blockWrites como texto é recusado', () => {
  const r = validateRunRequest({ url: URL_OK, scenarios: ['load'], blockWrites: 'sim' });
  assert.equal(r.error, 'O campo blockWrites deve ser true ou false.');
});

test('summarizeTrace agrupa tarefas longas por tipo', async () => {
  const { summarizeTrace } = await import('../scenarios/broker/trace.js');
  const ev = (name, ts, dur, tid = 1) => ({ ph: 'X', name, ts, dur, pid: 1, tid });
  const trace = {
    traceEvents: [
      ev('RunTask', 0, 120000), ev('FunctionCall', 1000, 100000), ev('Layout', 2000, 5000),
      ev('RunTask', 500000, 70000), ev('Layout', 501000, 60000), ev('FunctionCall', 502000, 2000),
      ev('RunTask', 900000, 30000), ev('FunctionCall', 900100, 20000), // curta: ignorada
      { ph: 'B', name: 'Paint', ts: 0, pid: 1, tid: 1 },
    ],
  };
  assert.deepEqual(summarizeTrace(Buffer.from(JSON.stringify(trace))), [
    { kind: 'script', count: 1, totalMs: 120 },
    { kind: 'layout', count: 1, totalMs: 70 },
  ]);
});
