// broker-startup — Inicialização: tempo até a primeira cotação.
import { median, round } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import { item, navTimings, navigate, openPage, snapshot, waitFirstQuote } from './common.js';

const COLUMNS = [
  { key: 'index', label: '#' },
  { key: 'firstQuoteMs', label: '1ª cotação (ms)' },
  { key: 'firstWsMessageMs', label: '1ª mensagem WS (ms)' },
  { key: 'ttfbMs', label: 'TTFB (ms)' },
  { key: 'fcpMs', label: 'FCP (ms)' },
  { key: 'domContentLoadedMs', label: 'DOMContentLoaded (ms)' },
];

function summarize(rows) {
  const med = (key) => median(rows.map((r) => r[key]));
  return [
    item('firstQuoteMs', 'Tempo até a primeira cotação (mediana)', med('firstQuoteMs'), 'ms'),
    item('firstWsMessageMs', 'Tempo até a primeira mensagem de WebSocket (mediana)', med('firstWsMessageMs'), 'ms'),
    item('ttfbMs', 'TTFB (mediana)', med('ttfbMs'), 'ms'),
    item('fcpMs', 'First Contentful Paint (mediana)', med('fcpMs'), 'ms'),
    item('domContentLoadedMs', 'DOMContentLoaded (mediana)', med('domContentLoadedMs'), 'ms'),
  ];
}

export default {
  id: 'broker-startup',
  validate(body) {
    return brokerConfig(body, ['priceSelector'], ['wsUrlFilter', 'repeats', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { repeats } = ctx.config.broker;
    const rows = [];
    for (let i = 1; i <= repeats; i++) {
      ctx.checkpoint();
      const row = await ctx.withReauth(async () => {
        const { context, page } = await openPage(ctx);
        try {
          await navigate(ctx, page);
          await waitFirstQuote(ctx, page);
          const snap = await snapshot(page, 0);
          const nav = await navTimings(page);
          return {
            index: i,
            firstQuoteMs: round(snap.price.firstUpdateMs, 1),
            firstWsMessageMs: round(snap.ws.firstMessageMs, 1),
            ttfbMs: round(nav.ttfbMs, 1),
            fcpMs: round(nav.fcpMs, 1),
            domContentLoadedMs: round(nav.domContentLoadedMs, 1),
          };
        } finally {
          await context.close().catch(() => {});
        }
      });
      rows.push(row);
      ctx.setResult('broker-startup', { summary: summarize(rows), table: { columns: COLUMNS, rows } });
      ctx.log('info', `Inicialização ${i}/${repeats}: primeira cotação em ${row.firstQuoteMs} ms.`);
    }
  },
};
