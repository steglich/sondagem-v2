// broker-favorites — Lista de favoritos: tempo para adicionar e remover e memória por repetição.
// Se a aplicação grava favoritos no servidor, a proteção de escrita bloqueia a chamada (decisão do usuário).
import { brokerConfig } from './fields.js';
import {
  MEM_COLUMNS, finishMemory, iterate, measure, noteNull, safeClick, timingItems, withPage,
} from './interaction.js';

const ID = 'broker-favorites';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['favoriteAddSelector', 'favoriteRemoveSelector'],
      ['favoritesListSelector', 'iterations', 'leakThresholdMB']);
  },
  async run(ctx) {
    const { favoriteAddSelector, favoriteRemoveSelector, favoritesListSelector } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const result = {
        summary: [],
        table: {
          columns: [
            { key: 'iteration', label: '#' },
            { key: 'addMs', label: 'Adicionar (ms)' },
            { key: 'removeMs', label: 'Remover (ms)' },
            ...MEM_COLUMNS,
          ],
          rows: [],
        },
        series: [],
      };
      await iterate(ctx, ID, page, cdp, result, async () => {
        const addMs = await measure(page, { selector: favoritesListSelector },
          () => safeClick(page.locator(favoriteAddSelector).first(), favoriteAddSelector));
        noteNull(ctx, addMs, favoritesListSelector);
        const removeMs = await measure(page, { selector: favoritesListSelector },
          () => safeClick(page.locator(favoriteRemoveSelector).first(), favoriteRemoveSelector));
        noteNull(ctx, removeMs, favoritesListSelector);
        return { addMs, removeMs };
      });
      const rows = result.table.rows;
      result.summary.push(
        ...timingItems('add', 'Tempo para adicionar favorito', rows.map((r) => r.addMs), favoritesListSelector),
        ...timingItems('remove', 'Tempo para remover favorito', rows.map((r) => r.removeMs), favoritesListSelector),
      );
      finishMemory(ctx, result);
      ctx.setResult(ID, result);
    });
  },
};
