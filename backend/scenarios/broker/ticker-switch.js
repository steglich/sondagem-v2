// broker-ticker-switch — Troca de ativos: tempo até o gráfico ser redesenhado e memória por troca.
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, finishMemory, iterate, measure, noteNull, safeClick, timingItems, waitAttached, withPage,
} from './interaction.js';

const ID = 'broker-ticker-switch';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['tickerSelector', 'chartSelector'],
      ['symbolSelector', 'iterations', 'leakThresholdMB', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { tickerSelector, chartSelector, symbolSelector, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: { columns: [{ key: 'iteration', label: '#' }, { key: 'switchMs', label: 'Troca (ms)' }, ...MEM_COLUMNS], rows: [] },
        series: [],
      };
      await waitAttached(ctx, page, chartSelector, s, `O gráfico "${chartSelector}" não apareceu em ${s} s.`);
      const count = await page.locator(tickerSelector).count();
      if (count < 2) {
        throw new Error(`São necessários pelo menos 2 elementos em "${tickerSelector}" (encontrados: ${count}).`);
      }
      await iterate(ctx, ID, page, cdp, result, async (i) => {
        const target = page.locator(tickerSelector).nth(i % count);
        const switchMs = await measure(page,
          { selector: chartSelector, canvas: true, changeSelector: symbolSelector ?? undefined },
          () => safeClick(target, tickerSelector));
        noteNull(ctx, switchMs, chartSelector);
        return { switchMs };
      });
      result.summary.push(...timingItems('switch', 'Tempo de troca de ativo',
        result.table.rows.map((r) => r.switchMs), chartSelector));
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
