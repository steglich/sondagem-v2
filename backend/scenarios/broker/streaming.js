// broker-streaming — Streaming de cotações: latência, tarefas longas, quadros, memória e DOM.
import { linearSlope, round } from '../../lib/stats.js';
import { brokerConfig } from './fields.js';
import {
  frameItems, item, longTaskItems, navigate, observe, openPage, snapshot, waitFirstQuote,
} from './common.js';
import { KIND_LABELS, summarizeTrace } from './trace.js';

const TRACE_MAX_SECONDS = 30;

function summarize(snap, elapsedSeconds, heap, dom) {
  const heapSlope = linearSlope(heap.points.map((p) => ({ x: p.x / 60, y: p.y })));
  const nodes = dom.points;
  return [
    item('priceUpdates', 'Atualizações do preço', snap.price.updates, 'un'),
    item('priceUpdatesPerSecond', 'Atualizações do preço por segundo',
      elapsedSeconds > 0 ? snap.price.updates / elapsedSeconds : null, '/s'),
    item('wsMessages', 'Mensagens de WebSocket', snap.ws.messages, 'un'),
    item('latencyCount', 'Latências medidas', snap.latency.count, 'un'),
    item('latencyP50Ms', 'Latência de atualização (mediana)', snap.latency.p50, 'ms'),
    item('latencyP95Ms', 'Latência de atualização (p95)', snap.latency.p95, 'ms'),
    item('latencyMaxMs', 'Latência de atualização (máxima)', snap.latency.max, 'ms'),
    ...longTaskItems(snap.longTasks),
    ...frameItems(snap.frames),
    { key: 'heapSlopeMBPerMin', label: 'Crescimento do heap', value: round(heapSlope, 3), unit: 'MB/min' },
    item('domNodesDelta', 'Variação de nós DOM', nodes.length ? nodes[nodes.length - 1].y - nodes[0].y : null, 'nós'),
  ];
}

export default {
  id: 'broker-streaming',
  validate(body) {
    return brokerConfig(body, ['priceSelector'],
      ['wsUrlFilter', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds', 'captureTrace']);
  },
  async run(ctx) {
    const { observeSeconds, captureTrace } = ctx.config.broker;
    await ctx.withReauth(async () => {
      const heap = { key: 'heapMB', label: 'Heap após coleta de lixo', unit: 'MB', xLabel: 's', points: [] };
      const dom = { key: 'domNodes', label: 'Nós DOM', unit: 'nós', xLabel: 's', points: [] };
      const result = { summary: [], series: [heap, dom] };
      const { context, page, cdp } = await openPage(ctx);
      let tracing = false;
      const stopTrace = async () => {
        if (!tracing) return;
        tracing = false;
        try {
          const kinds = summarizeTrace(await ctx.browser.stopTracing()); // o buffer é descartado aqui
          result.table = {
            columns: [
              { key: 'kind', label: 'Tipo' },
              { key: 'count', label: 'Tarefas' },
              { key: 'totalMs', label: 'Tempo total (ms)' },
            ],
            rows: kinds.map((k) => ({ kind: KIND_LABELS[k.kind], count: k.count, totalMs: k.totalMs })),
          };
        } catch {
          ctx.log('warn', 'Não foi possível concluir o trace; o detalhamento das tarefas longas ficou de fora.');
        }
      };
      try {
        await navigate(ctx, page);
        await waitFirstQuote(ctx, page);
        const t0 = await page.evaluate(() => window.__sondagem.now());
        if (captureTrace) {
          await ctx.browser.startTracing(page, { categories: ['devtools.timeline', 'v8', 'blink.user_timing'] });
          tracing = true;
        }
        await page.evaluate(() => window.__sondagem.startFrames());
        let snap = null;
        let lastElapsed = 0;
        await observe(ctx, page, cdp, async (elapsed, mem) => {
          if (tracing && elapsed >= Math.min(TRACE_MAX_SECONDS, observeSeconds)) await stopTrace();
          heap.points.push({ x: elapsed, y: mem.heapMB });
          dom.points.push({ x: elapsed, y: mem.domNodes });
          snap = await snapshot(page, t0);
          lastElapsed = elapsed;
          result.summary = summarize(snap, elapsed, heap, dom);
          ctx.setResult('broker-streaming', result);
          ctx.log('info', `Streaming ${elapsed} s: ${snap.price.updates} atualizações do preço.`);
        });
        await stopTrace();
        await page.evaluate(() => window.__sondagem.stopFrames());
        snap = await snapshot(page, t0);
        result.summary = summarize(snap, lastElapsed, heap, dom);
        ctx.setResult('broker-streaming', result);
        if (snap.price.updates === 0) {
          ctx.log('warn', 'Nenhuma atualização de preço durante a observação. O feed está ativo?');
        } else if (snap.latency.count === 0) {
          ctx.log('warn', 'Nenhuma mensagem de WebSocket associada às atualizações; a latência não pôde ser medida (a aplicação pode usar outro canal).');
        }
      } finally {
        if (tracing) await ctx.browser.stopTracing().catch(() => {});
        await context.close().catch(() => {});
      }
    });
  },
};
