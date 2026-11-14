// broker-navigation — Navegação entre telas: tempo até a área de conteúdo mudar a cada troca.
import { median } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, finishMemory, iterate, measure, noteNull, safeClick, timingItems, withPage,
} from './interaction.js';

const ID = 'broker-navigation';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['screenSelectors', 'contentSelector'], ['iterations', 'leakThresholdMB']);
  },
  async run(ctx) {
    const { screenSelectors, contentSelector } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: {
          columns: [
            { key: 'iteration', label: '#' },
            { key: 'switchMedianMs', label: 'Troca de tela — mediana (ms)' },
            { key: 'switchMaxMs', label: 'Troca de tela — máximo (ms)' },
            ...MEM_COLUMNS,
          ],
          rows: [],
        },
        series: [],
      };
      const all = [];
      await iterate(ctx, ID, page, cdp, result, async () => {
        const round = [];
        for (const sel of screenSelectors) {
          ctx.checkpoint();
          const ms = await measure(page, { selector: contentSelector }, () => safeClick(page.locator(sel).first(), sel));
          noteNull(ctx, ms, contentSelector);
          round.push(ms);
          all.push(ms);
        }
        const nums = round.filter((v) => typeof v === 'number');
        return { switchMedianMs: median(nums), switchMaxMs: nums.length ? Math.max(...nums) : null };
      });
      result.summary.push(...timingItems('screen', 'Tempo de troca de tela', all, contentSelector));
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
