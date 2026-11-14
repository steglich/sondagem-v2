// broker-saved-session — Sessão salva: tempo até a tela ficar utilizável, já autenticado.
// Nenhuma senha é digitada: este cenário não preenche campo algum.
import { existsSync } from 'node:fs';
import { median, round } from '../../lib/stats.js';
import { sessionPath } from '../../lib/sessions.js';
import { brokerConfig } from './fields.js';
import { item, navTimings, navigate, openPage } from './common.js';

const COLUMNS = [
  { key: 'index', label: '#' },
  { key: 'usableMs', label: 'Tela utilizável (ms)' },
  { key: 'domContentLoadedMs', label: 'DOMContentLoaded (ms)' },
];

export default {
  id: 'broker-saved-session',
  validate(body) {
    return brokerConfig(body, ['priceSelector'], ['readySelector', 'repeats', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    if (!existsSync(sessionPath(ctx.run.url))) {
      const host = new URL(ctx.run.url).host;
      throw new Error(`Não há sessão salva para ${host}. Rode antes uma execução com "Exige login".`);
    }
    const { repeats, readySelector, priceSelector, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    const ready = readySelector ?? priceSelector;
    const rows = [];
    for (let i = 1; i <= repeats; i++) {
      ctx.checkpoint();
      const row = await ctx.withReauth(async () => {
        const { context, page } = await openPage(ctx);
        try {
          await navigate(ctx, page);
          try {
            await page.waitForSelector(ready, { state: 'visible', timeout: s * 1000 });
          } catch (err) {
            if (ctx.signal.aborted) throw err;
            throw new Error(`A tela não ficou utilizável em ${s} s (elemento "${ready}" não visível).`);
          }
          const usableMs = await page.evaluate(() => window.__sondagem.now());
          const nav = await navTimings(page);
          return { index: i, usableMs: round(usableMs, 1), domContentLoadedMs: round(nav.domContentLoadedMs, 1) };
        } finally {
          await context.close().catch(() => {});
        }
      });
      rows.push(row);
      ctx.setResult('broker-saved-session', {
        summary: [
          item('usableMs', 'Tempo até a tela utilizável (mediana)', median(rows.map((r) => r.usableMs)), 'ms'),
          item('domContentLoadedMs', 'DOMContentLoaded (mediana)', median(rows.map((r) => r.domContentLoadedMs)), 'ms'),
        ],
        table: { columns: COLUMNS, rows },
      });
      ctx.log('info', `Sessão salva ${i}/${repeats}: tela utilizável em ${row.usableMs} ms.`);
    }
  },
};
