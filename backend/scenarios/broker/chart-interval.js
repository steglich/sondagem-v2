// broker-chart-interval — Troca de intervalo do gráfico: tempo de redesenho e memória por troca.
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, finishMemory, iterate, measure, noteNull, safeClick, timingItems, waitAttached, withPage,
} from './interaction.js';

const ID = 'broker-chart-interval';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['intervalSelectors', 'chartSelector'],
      ['iterations', 'leakThresholdMB', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { intervalSelectors, chartSelector, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: { columns: [{ key: 'iteration', label: '#' }, { key: 'redrawMs', label: 'Redesenho (ms)' }, ...MEM_COLUMNS], rows: [] },
        series: [],
      };
      await waitAttached(ctx, page, chartSelector, s, `O gráfico "${chartSelector}" não apareceu em ${s} s.`);
      const n = intervalSelectors.length;
      await iterate(ctx, ID, page, cdp, result, async (i) => {
        const sel = intervalSelectors[i % n];
        const redrawMs = await measure(page, { selector: chartSelector, canvas: true },
          () => safeClick(page.locator(sel).first(), sel));
        noteNull(ctx, redrawMs, chartSelector);
        return { redrawMs };
      });
      result.summary.push(...timingItems('redraw', 'Tempo de redesenho do gráfico',
        result.table.rows.map((r) => r.redrawMs), chartSelector));
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
