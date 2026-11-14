// broker-book — Livro de ofertas e negócios: ritmo de atualização, travamentos e crescimento de linhas.
import { brokerConfig } from './fields.js';
import { frameItems, item, longTaskItems, navigate, observe, openPage, snapshot } from './common.js';

function summarize(snap, elapsedSeconds, start, hasTrades, dom) {
  const rate = (n) => (elapsedSeconds > 0 ? n / elapsedSeconds : null);
  const book = snap.watchers.book;
  const trades = snap.watchers.trades;
  const nodes = dom.points;
  return [
    item('bookUpdates', 'Atualizações do livro', book.updates, 'un'),
    item('bookUpdatesPerSecond', 'Atualizações do livro por segundo', rate(book.updates), '/s'),
    ...(hasTrades ? [
      item('tradesUpdates', 'Atualizações dos negócios', trades.updates, 'un'),
      item('tradesUpdatesPerSecond', 'Atualizações dos negócios por segundo', rate(trades.updates), '/s'),
    ] : []),
    ...longTaskItems(snap.longTasks),
    ...frameItems(snap.frames),
    item('bookRowsStart', 'Linhas do livro (início)', start.bookRows, 'un'),
    item('bookRowsEnd', 'Linhas do livro (fim)', book.rows, 'un'),
    ...(hasTrades ? [
      item('tradesRowsStart', 'Linhas dos negócios (início)', start.tradesRows, 'un'),
      item('tradesRowsEnd', 'Linhas dos negócios (fim)', trades.rows, 'un'),
    ] : []),
    item('domNodesDelta', 'Variação de nós DOM', nodes.length ? nodes[nodes.length - 1].y - nodes[0].y : null, 'nós'),
  ];
}

export default {
  id: 'broker-book',
  validate(body) {
    return brokerConfig(body, ['bookSelector'],
      ['tradesSelector', 'rowSelector', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds']);
  },
  async run(ctx) {
    const { bookSelector, tradesSelector, rowSelector, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
    const hasTrades = Boolean(tradesSelector);
    await ctx.withReauth(async () => {
      const bookRows = { key: 'bookRows', label: 'Linhas do livro', unit: 'un', xLabel: 's', points: [] };
      const tradesRows = { key: 'tradesRows', label: 'Linhas dos negócios', unit: 'un', xLabel: 's', points: [] };
      const dom = { key: 'domNodes', label: 'Nós DOM', unit: 'nós', xLabel: 's', points: [] };
      const result = { summary: [], series: hasTrades ? [bookRows, tradesRows, dom] : [bookRows, dom] };
      const { context, page, cdp } = await openPage(ctx);
      try {
        await navigate(ctx, page);
        try {
          await page.waitForSelector(bookSelector, { state: 'attached', timeout: s * 1000 });
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`O livro de ofertas não apareceu em ${s} s (elemento "${bookSelector}").`);
        }
        await page.evaluate(({ b, t, r }) => {
          window.__sondagem.watch('book', b, r);
          if (t) window.__sondagem.watch('trades', t, r);
        }, { b: bookSelector, t: tradesSelector, r: rowSelector });
        const t0 = await page.evaluate(() => window.__sondagem.now());
        const first = await snapshot(page, t0);
        const start = { bookRows: first.watchers.book.rows, tradesRows: hasTrades ? first.watchers.trades.rows : null };
        await page.evaluate(() => window.__sondagem.startFrames());
        let snap = first;
        let lastElapsed = 0;
        await observe(ctx, page, cdp, async (elapsed, mem) => {
          snap = await snapshot(page, t0);
          lastElapsed = elapsed;
          bookRows.points.push({ x: elapsed, y: snap.watchers.book.rows });
          if (hasTrades) tradesRows.points.push({ x: elapsed, y: snap.watchers.trades.rows });
          dom.points.push({ x: elapsed, y: mem.domNodes });
          result.summary = summarize(snap, elapsed, start, hasTrades, dom);
          ctx.setResult('broker-book', result);
          ctx.log('info', `Livro de ofertas ${elapsed} s: ${snap.watchers.book.updates} atualizações.`);
        });
        await page.evaluate(() => window.__sondagem.stopFrames());
        snap = await snapshot(page, t0);
        result.summary = summarize(snap, lastElapsed, start, hasTrades, dom);
        ctx.setResult('broker-book', result);
      } finally {
        await context.close().catch(() => {});
      }
    });
  },
};
