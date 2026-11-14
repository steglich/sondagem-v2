// broker-search — Busca de ativo: atraso entre cada tecla e a atualização das sugestões.
import { median } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import { item } from './common.js';
import {
  MEM_COLUMNS, assertNotPassword, finishMemory, iterate, measure, noteNull, safeClick, timingItems, withPage,
} from './interaction.js';

const ID = 'broker-search';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['searchInputSelector', 'searchQuery', 'suggestionsSelector'],
      ['suggestionItemSelector', 'iterations', 'leakThresholdMB']);
  },
  async run(ctx) {
    const { searchInputSelector, searchQuery, suggestionsSelector, suggestionItemSelector } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: {
          columns: [
            { key: 'iteration', label: '#' },
            { key: 'keyDelayMedianMs', label: 'Atraso por tecla — mediana (ms)' },
            { key: 'keyDelayMaxMs', label: 'Atraso por tecla — máximo (ms)' },
            ...MEM_COLUMNS,
          ],
          rows: [],
        },
        series: [],
      };
      const input = page.locator(searchInputSelector).first();
      await assertNotPassword(input, searchInputSelector);
      const allDelays = [];
      await iterate(ctx, ID, page, cdp, result, async () => {
        await input.click({ timeout: 10000 });
        await input.fill('');
        await ctx.sleep(100); // deixa a página reagir à limpeza antes da primeira tecla
        const delays = [];
        for (const ch of searchQuery) {
          ctx.checkpoint();
          const d = await measure(page, { selector: suggestionsSelector }, () => page.keyboard.type(ch), 3000);
          noteNull(ctx, d, suggestionsSelector);
          delays.push(d);
          allDelays.push(d);
        }
        if (suggestionItemSelector) {
          const first = page.locator(suggestionItemSelector).first();
          if (await first.isVisible()) await safeClick(first, suggestionItemSelector);
        }
        const nums = delays.filter((d) => typeof d === 'number');
        return { keyDelayMedianMs: median(nums), keyDelayMaxMs: nums.length ? Math.max(...nums) : null };
      });
      result.summary.push(
        ...timingItems('keyDelay', 'Atraso entre tecla e sugestões', allDelays, suggestionsSelector),
        item('keysMeasured', 'Teclas medidas', allDelays.length, 'un'),
      );
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
