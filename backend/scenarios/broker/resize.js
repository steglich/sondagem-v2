// broker-resize — Redimensionamento: tempo de reflow e quadros perdidos após mudar o tamanho da janela.
import { brokerConfig } from './fields.js';
import { item, navigate, openPage, snapshot } from './common.js';
import { measure, noteNull, timingItems } from './interaction.js';

const ID = 'broker-resize';
const parse = (v) => {
  const [w, h] = v.split('x').map(Number);
  return { width: w, height: h };
};

const COLUMNS = [
  { key: 'iteration', label: '#' },
  { key: 'viewport', label: 'Tamanho' },
  { key: 'reflowMs', label: 'Reflow (ms)' },
  { key: 'framesDropped', label: 'Quadros perdidos' },
  { key: 'frameMaxGapMs', label: 'Maior intervalo (ms)' },
];

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, [], ['viewports', 'iterations']);
  },
  async run(ctx) {
    const { viewports, iterations } = ctx.config.broker;
    await ctx.withReauth(async () => {
      const result = { summary: [], table: { columns: COLUMNS, rows: [] } };
      const { context, page } = await openPage(ctx);
      try {
        await page.setViewportSize(parse(viewports[0]));
        await navigate(ctx, page);
        for (let i = 1; i <= iterations; i++) {
          ctx.checkpoint();
          const vp = viewports[i % viewports.length];
          const reflowMs = await measure(page, { selector: 'body', startNow: true, event: 'resize' },
            () => page.setViewportSize(parse(vp)));
          noteNull(ctx, reflowMs, 'body');
          await page.evaluate(() => window.__sondagem.startFrames());
          await ctx.sleep(1000);
          await page.evaluate(() => window.__sondagem.stopFrames());
          const f = (await snapshot(page, 0)).frames;
          // `viewport` é o texto informado pelo próprio usuário (configuração), não conteúdo da página.
          result.table.rows.push({
            iteration: i, viewport: vp, reflowMs, framesDropped: f.dropped, frameMaxGapMs: Math.round(f.maxGapMs * 10) / 10,
          });
          result.summary = [
            ...timingItems('reflow', 'Tempo de reflow', result.table.rows.map((r) => r.reflowMs), 'body'),
            item('framesDroppedTotal', 'Quadros perdidos após redimensionar',
              result.table.rows.reduce((sum, r) => sum + r.framesDropped, 0), 'un'),
          ];
          ctx.setResult(ID, result);
          ctx.log('info', `${ID}: repetição ${i}/${iterations} (${vp}).`);
        }
      } finally {
        await context.close().catch(() => {});
      }
    });
  },
};
