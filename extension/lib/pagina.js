// Injeção da instrumentação pelo CDP (design D1) e leitura das janelas de medição.
// O script da página é uma função autocontida; vai como texto `(função)(cfg)`.

/** `cfg` leva só o que a página precisa (seletores, filtro e o início dos quadros). */
export function configDaPagina(configDominio) {
  const c = configDominio ?? {};
  const cfg = { priceSelector: c.priceSelector ?? '', iniciarQuadros: true };
  if (c.wsUrlFilter) cfg.wsUrlFilter = c.wsUrlFilter;
  if (c.listSelector) {
    cfg.listSelector = c.listSelector;
    if (c.rowSelector) cfg.rowSelector = c.rowSelector;
  }
  return cfg;
}

/** Texto a injetar: a função e a configuração. */
export function montarExpressao(funcao, cfg) {
  return `(${funcao.toString()})(${JSON.stringify(cfg)})`;
}

export const LEITURA_DA_JANELA =
  '(window.__sondagem && window.__sondagem.takeWindow) ? JSON.stringify(window.__sondagem.takeWindow()) : null';
export const PARAR_A_PAGINA = 'window.__sondagem && window.__sondagem.stop && window.__sondagem.stop()';

// ---- o que sai da janela vira evento: só números, e só os campos conhecidos

const ehInteiro = (v) => Number.isSafeInteger(v) && v >= 0;
const ehDuracao = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// Cada regra devolve `{ ok, valor }`. `obrigatorio`: o campo precisa ser válido. `opcional`: pode ser nulo.
const inteiro = (v) => ({ ok: ehInteiro(v), valor: v });
const duracao = (v) => ({ ok: ehDuracao(v), valor: v });
const duracaoOuNula = (v) => (v === null ? { ok: true, valor: null } : duracao(v));

/** O objeto inteiro ou `null`: um campo ruim derruba o grupo, nunca vai pela metade. */
function grupo(origem, regras) {
  if (origem === null || typeof origem !== 'object') return null;
  const saida = {};
  for (const [chave, regra] of Object.entries(regras)) {
    const r = regra(origem[chave]);
    if (!r.ok) return null;
    saida[chave] = r.valor;
  }
  return saida;
}

/**
 * Converte a janela lida da página nos campos do evento `sample`, montados chave por chave.
 * Nunca copia o objeto recebido: a página pode ter adulterado `__sondagem`, e uma chave
 * a mais, um texto ou um número não finito faria o aplicativo recusar o lote inteiro.
 */
export function camposDaPagina(janela) {
  const j = janela && typeof janela === 'object' ? janela : {};
  const lista = j.watchers && typeof j.watchers === 'object' ? j.watchers.list : null;
  const vigia = grupo(lista ?? null, { updates: inteiro, rows: inteiro });
  return {
    longTasks: grupo(j.longTasks, { count: inteiro, totalMs: duracao, maxMs: duracao }),
    frames: grupo(j.frames, { total: inteiro, dropped: inteiro, maxGapMs: duracao }),
    ws: grupo(j.ws, { messages: inteiro, opens: inteiro, closes: inteiro }),
    price: grupo(j.price, { updates: inteiro }),
    latency: grupo(j.latency, { count: inteiro, p50: duracaoOuNula, p95: duracaoOuNula, max: duracaoOuNula }),
    watchers: vigia ? { list: vigia } : null,
  };
}
