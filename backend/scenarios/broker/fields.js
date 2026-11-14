import { intField, textField, boolField } from '../../lib/fields.js';

// A fase 6 acrescenta linhas nesta tabela.
export const BROKER_FIELDS = {
  priceSelector:  { type: 'text', label: 'o seletor do elemento de preço' },
  wsUrlFilter:    { type: 'text', label: 'o filtro de URL do WebSocket', maxLength: 200 },
  readySelector:  { type: 'text', label: 'o seletor de tela pronta' },
  bookSelector:   { type: 'text', label: 'o seletor do livro de ofertas' },
  tradesSelector: { type: 'text', label: 'o seletor da lista de negócios' },
  rowSelector:    { type: 'text', label: 'o seletor de linha', def: 'tr' },
  observeSeconds:           { type: 'int', label: 'Duração da observação (s)', min: 10, max: 300, def: 120 },
  sampleIntervalSeconds:    { type: 'int', label: 'Intervalo entre amostras (s)', min: 2, max: 60, def: 10 },
  firstQuoteTimeoutSeconds: { type: 'int', label: 'Espera pela primeira cotação (s)', min: 5, max: 120, def: 30 },
  repeats:                  { type: 'int', label: 'Repetições', min: 1, max: 10, def: 3 },
  captureTrace:             { type: 'bool', label: 'captureTrace', def: false },
};

// required/optional: nomes de campos. Retorna { config: { broker: {...} } } ou { error }.
export function brokerConfig(body, required, optional = []) {
  const source = body.broker;
  if (source !== undefined && (source === null || typeof source !== 'object' || Array.isArray(source))) {
    return { error: 'O campo broker deve ser um objeto.' };
  }
  const input = source || {};
  const out = {};
  for (const name of [...required, ...optional]) {
    const spec = BROKER_FIELDS[name];
    const isRequired = required.includes(name);
    let r;
    if (spec.type === 'int') r = intField(input[name], spec);
    else if (spec.type === 'bool') r = boolField(input[name], spec);
    else r = textField(input[name], { label: spec.label, required: isRequired, maxLength: spec.maxLength || 500 });
    if (r.error) return { error: r.error };
    out[name] = r.value ?? spec.def ?? null;
  }
  return { config: { broker: out } };
}
