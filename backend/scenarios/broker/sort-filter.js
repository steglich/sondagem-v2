// broker-sort-filter — Ordenação e filtro: tempo até a tabela ser atualizada e memória por repetição.
import { median } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, assertNotPassword, finishMemory, iterate, measure, noteNull, safeClick, timingItems, withPage,
} from './interaction.js';

const ID = 'broker-sort-filter';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['sortSelectors', 'tableSelector'],
      ['filterInputSelector', 'filterText', 'iterations', 'leakThresholdMB']);
  },
  async run(ctx) {
    const { sortSelectors, tableSelector, filterInputSelector, filterText } = ctx.config.broker;
    const hasFilter = Boolean(filterInputSelector && filterText);
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: {
          columns: [
            { key: 'iteration', label: '#' },
            { key: 'sortMedianMs', label: 'Ordenação — mediana (ms)' },
            { key: 'filterMs', label: 'Filtro (ms)' },
            ...MEM_COLUMNS,
          ],
          rows: [],
        },
        series: [],
      };
      const filterInput = hasFilter ? page.locator(filterInputSelector).first() : null;
      if (filterInput) await assertNotPassword(filterInput, filterInputSelector);
      const sorts = [];
      await iterate(ctx, ID, page, cdp, result, async () => {
        const round = [];
        for (const sel of sortSelectors) {
          ctx.checkpoint();
          const ms = await measure(page, { selector: tableSelector }, () => safeClick(page.locator(sel).first(), sel));
          noteNull(ctx, ms, tableSelector);
          round.push(ms);
          sorts.push(ms);
        }
        let filterMs = null;
        if (filterInput) {
          filterMs = await measure(page, { selector: tableSelector, startNow: true }, () => filterInput.fill(filterText));
          noteNull(ctx, filterMs, tableSelector);
          await filterInput.fill('');
          await ctx.sleep(300);
        }
        const nums = round.filter((v) => typeof v === 'number');
        return { sortMedianMs: median(nums), filterMs };
      });
      result.summary.push(...timingItems('sort', 'Tempo de ordenação', sorts, tableSelector));
      if (hasFilter) {
        result.summary.push(...timingItems('filter', 'Tempo de filtro', result.table.rows.map((r) => r.filterMs), tableSelector));
      }
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
