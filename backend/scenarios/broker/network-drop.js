// broker-network-drop — Queda e volta da rede: tempo de reconexão e tempo sem dados.
// Não falha quando a aplicação não reconecta: isso é um achado, registrado em recoveredCount.
import { median, round } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import { item, snapshot, waitFirstQuote } from './common.js';
import { withPage } from './interaction.js';

const ID = 'broker-network-drop';

const COLUMNS = [
  { key: 'index', label: '#' },
  { key: 'recoveryMs', label: 'Recuperação (ms)' },
  { key: 'staleMs', label: 'Sem dados (ms)' },
  { key: 'errorShown', label: 'Erro exibido (1 = sim)' },
  { key: 'updatesDuringDrop', label: 'Atualizações durante a queda' },
];

function summarize(rows, repeats, hasError) {
  const recovered = rows.filter((r) => typeof r.recoveryMs === 'number');
  const recovery = recovered.map((r) => r.recoveryMs);
  return [
    item('recoveryMedianMs', 'Tempo de reconexão (mediana)', median(recovery), 'ms'),
    item('recoveryMaxMs', 'Tempo de reconexão (máximo)', recovery.length ? Math.max(...recovery) : null, 'ms'),
    item('staleMedianMs', 'Tempo sem dados (mediana)', median(recovered.map((r) => r.staleMs)), 'ms'),
    item('recoveredCount', 'Recuperações', recovered.length, 'un'),
    item('repeats', 'Quedas simuladas', repeats, 'un'),
    ...(hasError ? [item('errorShownCount', 'Quedas com erro exibido', rows.filter((r) => r.errorShown === 1).length, 'un')] : []),
  ];
}

export default {
  id: ID,
  validate(body) {
    return brokerConfig(body, ['priceSelector'],
      ['wsUrlFilter', 'offlineSeconds', 'errorSelector', 'repeats', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { offlineSeconds, errorSelector, repeats, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    await withPage(ctx, async ({ context, page }) => {
      const result = { summary: [], table: { columns: COLUMNS, rows: [] } };
      try {
        await waitFirstQuote(ctx, page);
        for (let i = 1; i <= repeats; i++) {
          ctx.checkpoint();
          const tDrop = await page.evaluate(() => window.__sondagem.now());
          await context.setOffline(true);
          await page.evaluate(() => window.__sondagem.closeSockets());
          await ctx.sleep(offlineSeconds * 1000);
          const errorShown = errorSelector
            ? ((await page.locator(errorSelector).first().isVisible()) ? 1 : 0)
            : null;
          const during = (await snapshot(page, tDrop + 500)).price.updates;
          if (during > 0) {
            ctx.log('warn', 'Chegaram atualizações de preço durante a queda simulada; a conexão pode não ter caído de verdade.');
          }
          const tRestore = await page.evaluate(() => window.__sondagem.now());
          await context.setOffline(false);
          let tBack = null;
          try {
            await page.waitForFunction((t) => window.__sondagem.priceUpdateAfter(t) !== null, tRestore, { timeout: s * 1000 });
            tBack = await page.evaluate((t) => window.__sondagem.priceUpdateAfter(t), tRestore);
          } catch (err) {
            if (ctx.signal.aborted) throw err;
          }
          result.table.rows.push({
            index: i,
            recoveryMs: tBack === null ? null : round(tBack - tRestore, 1),
            staleMs: tBack === null ? null : round(tBack - tDrop, 1),
            errorShown,
            updatesDuringDrop: during,
          });
          result.summary = summarize(result.table.rows, repeats, Boolean(errorSelector));
          ctx.setResult(ID, result);
          if (tBack === null) {
            ctx.log('warn', `Os dados não voltaram em ${s} s depois de restaurar a rede.`);
            break;
          }
          ctx.log('info', `${ID}: queda ${i}/${repeats}, dados voltaram em ${round(tBack - tRestore, 1)} ms.`);
          if (i < repeats) await ctx.sleep(2000);
        }
      } finally {
        await context.setOffline(false).catch(() => {});
      }
    });
  },
};
