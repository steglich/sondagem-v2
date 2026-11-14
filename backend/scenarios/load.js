import { intField } from '../lib/fields.js';
import { median, round } from '../lib/stats.js';

const METRICS = [
  ['ttfbMs', 1], ['fcpMs', 1], ['domContentLoadedMs', 1], ['loadMs', 1], ['heapMB', 3], ['domNodes', 0],
];

export function computeMedian(samples) {
  const out = {};
  for (const [key, decimals] of METRICS) {
    out[key] = round(median(samples.map((s) => s[key])), decimals);
  }
  return out;
}

async function measureOnce(ctx, index) {
  const context = await ctx.newContext();
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.goto(ctx.run.url, { waitUntil: 'load', timeout: 60000 });
    await ctx.checkSession(page);
    // loadEventEnd só é preenchido depois que o evento load termina.
    await page.waitForFunction(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return Boolean(nav) && nav.loadEventEnd > 0;
    }, null, { timeout: 10000 });
    await page.waitForTimeout(300); // tempo para o FCP ser registrado
    const t = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      return {
        ttfbMs: nav.responseStart,
        fcpMs: fcp ? fcp.startTime : null,
        domContentLoadedMs: nav.domContentLoadedEventEnd,
        loadMs: nav.loadEventEnd,
      };
    });
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = (name) => {
      const found = metrics.find((m) => m.name === name);
      return found ? found.value : null;
    };
    const heapBytes = metric('JSHeapUsedSize');
    return {
      index,
      ttfbMs: round(t.ttfbMs, 1),
      fcpMs: round(t.fcpMs, 1),
      domContentLoadedMs: round(t.domContentLoadedMs, 1),
      loadMs: round(t.loadMs, 1),
      heapMB: heapBytes === null ? null : round(heapBytes / 1048576, 3),
      domNodes: metric('Nodes'),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

export default {
  id: 'load',
  validate(body) {
    const r = intField(body.loadRepeats, { label: 'Repetições do carregamento', min: 1, max: 10, def: 3 });
    if (r.error) return { error: r.error };
    return { config: { loadRepeats: r.value } };
  },
  async run(ctx) {
    const total = ctx.config.loadRepeats;
    const result = { samples: [], median: null };
    for (let i = 1; i <= total; i++) {
      ctx.checkpoint();
      const sample = await ctx.withReauth(() => measureOnce(ctx, i));
      result.samples.push(sample);
      result.median = computeMedian(result.samples);
      ctx.setResult('load', result);
      ctx.log('info', `Carregamento ${i}/${total}: load em ${sample.loadMs} ms.`);
    }
  },
};
