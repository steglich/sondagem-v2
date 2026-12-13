import { camposDaPagina } from './pagina.js';

// Converte as métricas do CDP (`Performance.getMetrics`) e a janela da página no evento `sample`.
// Só números finitos e não negativos passam; o resto vira `null`.

const MB = 1048576;

function mapa(metricas) {
  const m = new Map();
  for (const { name, value } of Array.isArray(metricas) ? metricas : []) m.set(name, value);
  return m;
}

function numero(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function inteiro(v) {
  return Number.isInteger(v) && v >= 0 ? v : null;
}

/** `t`: milissegundos desde o início da sessão. `janela`: o que a página mediu no intervalo (ou `null`). */
export function montarAmostra(metricas, t, janela = null) {
  const m = mapa(metricas);
  const usado = numero(m.get('JSHeapUsedSize'));
  const total = numero(m.get('JSHeapTotalSize'));
  return {
    type: 'sample',
    t,
    heapUsedMB: usado === null ? null : usado / MB,
    heapTotalMB: total === null ? null : total / MB,
    nodes: inteiro(m.get('Nodes')),
    layoutCount: inteiro(m.get('LayoutCount')),
    recalcStyleCount: inteiro(m.get('RecalcStyleCount')),
    ...camposDaPagina(janela),
  };
}
