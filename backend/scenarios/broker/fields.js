import { intField, textField, boolField, numberField, listField } from '../../lib/fields.js';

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
  // Fase 6 — cenários de interação
  iterations:             { type: 'int', label: 'Repetições da interação', min: 3, max: 50, def: 10 },
  leakThresholdMB:        { type: 'number', label: 'Limite (MB por repetição)', minExclusive: 0, max: 1000, def: 0.1 },
  tickerSelector:         { type: 'text', label: 'o seletor dos ativos' },
  chartSelector:          { type: 'text', label: 'o seletor do gráfico' },
  symbolSelector:         { type: 'text', label: 'o seletor do código do ativo' },
  intervalSelectors:      { type: 'list', label: 'os seletores de intervalo do gráfico', min: 2, max: 8 },
  searchInputSelector:    { type: 'text', label: 'o seletor do campo de busca' },
  searchQuery:            { type: 'text', label: 'o texto da busca', maxLength: 20 },
  suggestionsSelector:    { type: 'text', label: 'o seletor da área de sugestões' },
  suggestionItemSelector: { type: 'text', label: 'o seletor de uma sugestão' },
  favoriteAddSelector:    { type: 'text', label: 'o seletor de adicionar favorito' },
  favoriteRemoveSelector: { type: 'text', label: 'o seletor de remover favorito' },
  favoritesListSelector:  { type: 'text', label: 'o seletor da lista de favoritos', def: 'body' },
  screenSelectors:        { type: 'list', label: 'os seletores das telas do menu', min: 2, max: 8 },
  contentSelector:        { type: 'text', label: 'o seletor da área de conteúdo' },
  detailsOpenSelector:    { type: 'text', label: 'o seletor que abre os detalhes' },
  detailsCloseSelector:   { type: 'text', label: 'o seletor que fecha os detalhes' },
  detailsSelector:        { type: 'text', label: 'o seletor do painel de detalhes' },
  listSelector:           { type: 'text', label: 'o seletor da lista grande' },
  scrollSteps:            { type: 'int', label: 'Passos de rolagem', min: 5, max: 200, def: 30 },
  scrollStepPx:           { type: 'int', label: 'Pixels por passo', min: 100, max: 5000, def: 600 },
  sortSelectors:          { type: 'list', label: 'os seletores de ordenação', min: 1, max: 8 },
  tableSelector:          { type: 'text', label: 'o seletor da tabela' },
  filterInputSelector:    { type: 'text', label: 'o seletor do campo de filtro' },
  filterText:             { type: 'text', label: 'o texto do filtro', maxLength: 50 },
  offlineSeconds:         { type: 'int', label: 'Tempo sem rede (s)', min: 2, max: 30, def: 5 },
  errorSelector:          { type: 'text', label: 'o seletor do aviso de erro' },
  viewports: {
    type: 'list', label: 'os tamanhos de janela', min: 2, max: 6,
    pattern: /^\d{3,4}x\d{3,4}$/, def: ['1366x768', '768x1024'],
  },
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
    else if (spec.type === 'number') r = numberField(input[name], spec);
    else if (spec.type === 'list') r = listField(input[name], { ...spec, min: isRequired ? spec.min : 0 });
    else r = textField(input[name], { label: spec.label, required: isRequired, maxLength: spec.maxLength || 500 });
    if (r.error) return { error: r.error };
    out[name] = r.value ?? spec.def ?? null;
  }
  return { config: { broker: out } };
}
