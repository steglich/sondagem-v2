// broker-details — Abrir e fechar detalhes: tempos de abrir e fechar e memória por repetição.
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, finishMemory, iterate, measure, noteNull, safeClick, timingItems, withPage,
} from './interaction.js';

const ID = 'broker-details';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['detailsOpenSelector', 'detailsCloseSelector', 'detailsSelector'],
      ['iterations', 'leakThresholdMB']);
  },
  async run(ctx) {
    const { detailsOpenSelector, detailsCloseSelector, detailsSelector } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: {
          columns: [
            { key: 'iteration', label: '#' },
            { key: 'openMs', label: 'Abrir (ms)' },
            { key: 'closeMs', label: 'Fechar (ms)' },
            ...MEM_COLUMNS,
          ],
          rows: [],
        },
        series: [],
      };
      await iterate(ctx, ID, page, cdp, result, async () => {
        const openMs = await measure(page, { selector: detailsSelector },
          () => safeClick(page.locator(detailsOpenSelector).first(), detailsOpenSelector));
        noteNull(ctx, openMs, detailsSelector);
        try {
          await page.waitForSelector(detailsSelector, { state: 'visible', timeout: 10000 });
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`O painel de detalhes "${detailsSelector}" não ficou visível após o clique.`);
        }
        // Ao fechar, o painel costuma ser removido: a mutação acontece no pai dele, por isso observa-se `body`.
        const closeMs = await measure(page, { selector: 'body' },
          () => safeClick(page.locator(detailsCloseSelector).first(), detailsCloseSelector));
        noteNull(ctx, closeMs, 'body');
        try {
          await page.waitForSelector(detailsSelector, { state: 'hidden', timeout: 10000 });
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`O painel de detalhes "${detailsSelector}" continuou visível após o clique de fechar.`);
        }
        return { openMs, closeMs };
      });
      const rows = result.table.rows;
      result.summary.push(
        ...timingItems('open', 'Tempo para abrir detalhes', rows.map((r) => r.openMs), detailsSelector),
        ...timingItems('close', 'Tempo para fechar detalhes', rows.map((r) => r.closeMs), 'body'),
      );
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
