import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile } from '../lib/stats.js';
import { listField } from '../lib/fields.js';
import { finishMemory, timingItems } from '../scenarios/broker/interaction.js';

test('percentile', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(values, 0.5), 60);
  assert.equal(percentile(values, 0.95), 100);
  assert.equal(percentile([5, null, 1], 0), 1);
  assert.equal(percentile([], 0.5), null);
});

test('listField ausente usa o padrão ou exige quando mínimo > 0', () => {
  assert.deepEqual(listField(undefined, { label: 'x', min: 2, max: 4, def: ['a', 'b'] }), { value: ['a', 'b'] });
  assert.deepEqual(listField(undefined, { label: 'os itens', min: 2, max: 4 }), { error: 'Informe os itens.' });
  assert.deepEqual(listField(undefined, { label: 'x', min: 0, max: 4 }), { value: [] });
});

test('listField recusa lista curta e item fora do padrão', () => {
  assert.equal(listField(['a'], { label: 'Lista', min: 2, max: 4 }).error, 'Lista deve ser uma lista de 2 a 4 itens válidos.');
  assert.ok(listField(['1366x768', 'grande'], { label: 'L', min: 2, max: 6, pattern: /^\d{3,4}x\d{3,4}$/ }).error);
  assert.deepEqual(listField([' a ', 'b'], { label: 'L', min: 2, max: 4 }), { value: ['a', 'b'] });
});

test('timingItems com todos null lança erro citando o seletor', () => {
  assert.throws(() => timingItems('switch', 'Troca', [null, null], '#grafico'), /#grafico/);
});

test('timingItems calcula mediana, p95 e máximo ignorando null', () => {
  const items = timingItems('switch', 'Troca', [10, null, 30, 20], '#g');
  assert.deepEqual(items.map((i) => [i.key, i.value]), [['switchMedianMs', 20], ['switchP95Ms', 30], ['switchMaxMs', 30]]);
});

function memResult(heapValues) {
  return {
    summary: [],
    series: [
      { points: heapValues.map((y, i) => ({ x: i + 1, y })) },
      { points: heapValues.map((_, i) => ({ x: i + 1, y: 100 })) },
    ],
  };
}

test('finishMemory: heap crescente de 1 MB por repetição é suspect', () => {
  const result = memResult([10, 11, 12, 13, 14]);
  finishMemory({ config: { broker: { leakThresholdMB: 0.1 } } }, result);
  assert.equal(result.verdict, 'suspect');
  assert.equal(result.summary.find((s) => s.key === 'heapSlopeMBPerIteration').value, 1);
});

test('finishMemory: heap estável é ok', () => {
  const result = memResult([10, 10, 10, 10]);
  finishMemory({ config: { broker: { leakThresholdMB: 0.1 } } }, result);
  assert.equal(result.verdict, 'ok');
  assert.equal(result.summary.find((s) => s.key === 'domNodesDelta').value, 0);
});

// --- brokerConfig de cada cenário de interação ---
const { SCENARIOS } = await import('../scenarios/index.js');

// Para cada cenário: um campo obrigatório (e o rótulo esperado na mensagem) e um corpo mínimo válido.
const CASES = {
  'broker-ticker-switch': { missing: 'chartSelector', label: 'o seletor do gráfico', ok: { tickerSelector: '.t', chartSelector: '#g' } },
  'broker-chart-interval': { missing: 'intervalSelectors', label: 'os seletores de intervalo do gráfico', ok: { intervalSelectors: ['.a', '.b'], chartSelector: '#g' } },
  'broker-search': { missing: 'searchQuery', label: 'o texto da busca', ok: { searchInputSelector: '#b', searchQuery: 'PE', suggestionsSelector: '#s' } },
  'broker-favorites': { missing: 'favoriteRemoveSelector', label: 'o seletor de remover favorito', ok: { favoriteAddSelector: '#a', favoriteRemoveSelector: '#r' } },
  'broker-navigation': { missing: 'contentSelector', label: 'o seletor da área de conteúdo', ok: { screenSelectors: ['.a', '.b'], contentSelector: '#c' } },
  'broker-details': { missing: 'detailsSelector', label: 'o seletor do painel de detalhes', ok: { detailsOpenSelector: '#o', detailsCloseSelector: '#c', detailsSelector: '#d' } },
  'broker-big-list': { missing: 'listSelector', label: 'o seletor da lista grande', ok: { listSelector: '#l' } },
  'broker-sort-filter': { missing: 'tableSelector', label: 'o seletor da tabela', ok: { sortSelectors: ['.s'], tableSelector: '#t' } },
  'broker-network-drop': { missing: 'priceSelector', label: 'o seletor do elemento de preço', ok: { priceSelector: '#p' } },
  'broker-resize': { missing: null, ok: {} },
};

for (const [id, c] of Object.entries(CASES)) {
  test(`brokerConfig de ${id}`, () => {
    const scenario = SCENARIOS[id];
    if (c.missing) {
      const broker = { ...c.ok };
      delete broker[c.missing];
      const r = scenario.validate({ broker });
      assert.ok(r.error && r.error.includes(c.label), `${id}: ${r.error}`);
    }
    const r = scenario.validate({ broker: c.ok });
    assert.equal(r.error, undefined, r.error);
    const b = r.config.broker;
    if ('iterations' in b) assert.equal(b.iterations, 10);
    if ('leakThresholdMB' in b) assert.equal(b.leakThresholdMB, 0.1);
    if (id === 'broker-resize') assert.deepEqual(b.viewports, ['1366x768', '768x1024']);
    if (id === 'broker-network-drop') assert.equal(b.offlineSeconds, 5);
    if (id === 'broker-big-list') assert.equal(b.scrollSteps, 30);
    if (id === 'broker-favorites') assert.equal(b.favoritesListSelector, 'body');
  });
}
