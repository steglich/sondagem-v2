import { intField, numberField, textField } from '../lib/fields.js';
import { linearSlope, round } from '../lib/stats.js';

async function readHeapMB(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const found = metrics.find((m) => m.name === 'JSHeapUsedSize');
  return round(found.value / 1048576, 3);
}

export default {
  id: 'leak',
  validate(body) {
    const iterations = intField(body.leakIterations, { label: 'Ações do vazamento', min: 3, max: 50, def: 10 });
    if (iterations.error) return { error: iterations.error };
    const selector = textField(body.actionSelector, {
      label: 'o seletor da ação do teste de vazamento',
      required: true,
    });
    if (selector.error) return { error: selector.error };
    const threshold = numberField(body.leakThresholdMB, {
      label: 'Limite (MB por ação)',
      minExclusive: 0,
      max: 1000,
      def: 0.1,
    });
    if (threshold.error) return { error: threshold.error };
    return {
      config: {
        leakIterations: iterations.value,
        actionSelector: selector.value,
        leakThresholdMB: threshold.value,
      },
    };
  },
  async run(ctx) {
    const { leakIterations, actionSelector, leakThresholdMB } = ctx.config;
    await ctx.withReauth(async () => {
      // Recomeça do zero a cada tentativa: depois de um novo login o heap é outro.
      const result = {
        actionSelector, samples: [], slopeMBPerIteration: null, thresholdMB: leakThresholdMB, verdict: null,
      };
      const context = await ctx.newContext();
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        await cdp.send('HeapProfiler.enable');
        await page.goto(ctx.run.url, { waitUntil: 'load', timeout: 60000 }); // única navegação do teste
        await ctx.checkSession(page);
        await ctx.sleep(1000);
        for (let i = 1; i <= leakIterations; i++) {
          ctx.checkpoint();
          try {
            await page.click(actionSelector, { timeout: 10000 });
          } catch (err) {
            if (ctx.signal.aborted) throw err;
            throw new Error(`Não foi possível clicar em "${actionSelector}" na ação ${i}: elemento não encontrado ou não clicável.`);
          }
          await ctx.sleep(800);
          await ctx.checkSession(page); // a ação pode ter levado à tela de login
          await cdp.send('HeapProfiler.collectGarbage');
          result.samples.push({ iteration: i, heapMB: await readHeapMB(cdp) });
          result.slopeMBPerIteration = round(
            linearSlope(result.samples.map((s) => ({ x: s.iteration, y: s.heapMB }))), 4);
          ctx.setResult('leak', result);
          ctx.log('info', `Vazamento ${i}/${leakIterations}: heap ${result.samples[i - 1].heapMB} MB.`);
        }
        result.verdict = result.slopeMBPerIteration > leakThresholdMB ? 'suspect' : 'ok';
        ctx.setResult('leak', result);
      } finally {
        await context.close().catch(() => {});
      }
    });
  },
};
