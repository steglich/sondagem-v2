// broker-big-list — Lista grande: quadros perdidos, tarefas longas e linhas durante a rolagem.
import { round } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import { frameItems, item, longTaskItems, sampleMemory, snapshot } from './common.js';
import { waitAttached, withPage } from './interaction.js';

const ID = 'broker-big-list';

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['listSelector'], ['rowSelector', 'scrollSteps', 'scrollStepPx', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { listSelector, rowSelector, scrollSteps, scrollStepPx, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    await withPage(ctx, async ({ page, cdp }) => {
      const rows = { key: 'rows', label: 'Linhas na lista', unit: 'un', xLabel: 'passo', points: [] };
      const result = { summary: [], series: [rows] };
      await waitAttached(ctx, page, listSelector, s, `A lista "${listSelector}" não apareceu.`);
      await page.evaluate(({ sel, r }) => window.__sondagem.watch('list', sel, r), { sel: listSelector, r: rowSelector });
      const before = await sampleMemory(page, cdp);
      const t0 = await page.evaluate(() => window.__sondagem.now());
      const rowsStart = (await snapshot(page, t0)).watchers.list.rows;
      await page.evaluate(() => window.__sondagem.startFrames());
      for (let step = 1; step <= scrollSteps; step++) {
        ctx.checkpoint();
        await page.evaluate(({ sel, px }) => {
          const el = document.querySelector(sel);
          if (el && el.scrollHeight > el.clientHeight) el.scrollBy(0, px);
          else window.scrollBy(0, px);
        }, { sel: listSelector, px: scrollStepPx });
        await ctx.sleep(100);
        if (step % 5 === 0) {
          rows.points.push({ x: step, y: (await snapshot(page, t0)).watchers.list.rows });
          ctx.setResult(ID, result);
        }
      }
      await page.evaluate(() => window.__sondagem.stopFrames());
      const snap = await snapshot(page, t0);
      const after = await sampleMemory(page, cdp);
      result.summary = [
        ...frameItems(snap.frames),
        ...longTaskItems(snap.longTasks),
        item('rowsStart', 'Linhas no início', rowsStart, 'un'),
        item('rowsEnd', 'Linhas no fim', snap.watchers.list.rows, 'un'),
        item('domNodesDelta', 'Variação de nós DOM',
          typeof after.domNodes === 'number' && typeof before.domNodes === 'number' ? after.domNodes - before.domNodes : null, 'nós'),
        item('heapDeltaMB', 'Variação do heap',
          typeof after.heapMB === 'number' && typeof before.heapMB === 'number' ? round(after.heapMB - before.heapMB, 3) : null,
          'MB', 3),
      ];
      ctx.setResult(ID, result);
      ctx.log('info', `${ID}: ${scrollSteps} passos de rolagem.`);
    });
  },
};
