// Utilitários dos cenários de home broker.
// Regra de privacidade (design D4): page.evaluate só devolve números, booleanos e null.
import { pageInstrumentation } from '../../instrumentation/page-script.js';
import { round } from '../../lib/stats.js';

export function item(key, label, value, unit, decimals = 2) {
  return { key, label, value: typeof value === 'number' ? round(value, decimals) : null, unit };
}

// Cria um contexto novo com a instrumentação instalada antes de qualquer script da página.
export async function openPage(ctx) {
  const context = await ctx.newContext();
  try {
    await context.addInitScript(pageInstrumentation, {
      priceSelector: ctx.config.broker.priceSelector ?? null,
      wsUrlFilter: ctx.config.broker.wsUrlFilter ?? null,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');
    return { context, page, cdp };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

export async function navigate(ctx, page) {
  await page.goto(ctx.run.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await ctx.checkSession(page);
}

export async function waitFirstQuote(ctx, page) {
  const { priceSelector, firstQuoteTimeoutSeconds: s } = ctx.config.broker;
  try {
    await page.waitForFunction(
      () => window.__sondagem.snapshot(0).price.firstUpdateMs !== null,
      null,
      { timeout: s * 1000 },
    );
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    throw new Error(`Nenhuma cotação apareceu em ${s} s no elemento "${priceSelector}". Fora do horário de pregão não há cotações; confira também o seletor.`);
  }
}

export function snapshot(page, sinceMs) {
  return page.evaluate((s) => window.__sondagem.snapshot(s), sinceMs);
}

// Tempos de navegação (mesma origem das métricas do cenário `load`).
export function navTimings(page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return {
      ttfbMs: nav ? nav.responseStart : null,
      fcpMs: fcp ? fcp.startTime : null,
      domContentLoadedMs: nav && nav.domContentLoadedEventEnd > 0 ? nav.domContentLoadedEventEnd : null,
    };
  });
}

// Força a coleta de lixo e lê heap e nós; a pausa é excluída de tarefas longas e quadros.
export async function sampleMemory(page, cdp) {
  await page.evaluate(() => window.__sondagem.suspend());
  try {
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = (name) => {
      const found = metrics.find((m) => m.name === name);
      return found ? found.value : null;
    };
    const heap = metric('JSHeapUsedSize');
    return { heapMB: heap === null ? null : round(heap / 1048576, 3), domNodes: metric('Nodes') };
  } finally {
    await page.evaluate(() => window.__sondagem.resume());
  }
}

// Observa por observeSeconds, amostrando a memória a cada sampleIntervalSeconds.
// As amostras são agendadas em horários fixos (intervalo, 2×intervalo, ..., observeSeconds) para que
// o tempo gasto na própria amostragem (coleta de lixo) não reduza o número de pontos.
export async function observe(ctx, page, cdp, onSample) {
  const { observeSeconds, sampleIntervalSeconds } = ctx.config.broker;
  const start = Date.now();
  const elapsed = () => (Date.now() - start) / 1000;
  for (let k = 1; ; k++) {
    const target = Math.min(k * sampleIntervalSeconds, observeSeconds);
    const wait = target - elapsed();
    if (wait > 0) await ctx.sleep(wait * 1000);
    ctx.checkpoint();
    await ctx.checkSession(page);
    const mem = await sampleMemory(page, cdp);
    await onSample(round(elapsed(), 1), mem);
    if (target >= observeSeconds) break;
  }
}

export function frameItems(frames) {
  return [
    item('framesTotal', 'Quadros observados', frames.total, 'un'),
    item('framesDropped', 'Quadros perdidos (> 33 ms)', frames.dropped, 'un'),
    item('framesDroppedPct', 'Quadros perdidos', frames.total === 0 ? 0 : (frames.dropped / frames.total) * 100, '%'),
    item('frameMaxGapMs', 'Maior intervalo entre quadros', frames.maxGapMs, 'ms'),
  ];
}

export function longTaskItems(longTasks) {
  return [
    item('longTaskCount', 'Tarefas longas (> 50 ms)', longTasks.count, 'un'),
    item('longTaskTotalMs', 'Tempo em tarefas longas', longTasks.totalMs, 'ms'),
    item('longTaskMaxMs', 'Maior tarefa longa', longTasks.maxMs, 'ms'),
  ];
}
