// Resumo de tarefas longas por tipo a partir de um trace do Chromium (só em memória; nada vai para o disco).
const KINDS = {
  script: ['FunctionCall', 'EvaluateScript', 'v8.compile', 'TimerFire', 'EventDispatch', 'FireAnimationFrame', 'RunMicrotasks'],
  layout: ['Layout', 'UpdateLayoutTree'],
  paint: ['Paint', 'PrePaint', 'Layerize', 'Commit'],
  gc: ['MajorGC', 'MinorGC', 'V8.GCScavenger', 'V8.GCCompactor'],
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, names]) => names.map((n) => [n, kind])));

export const KIND_LABELS = { script: 'JavaScript', layout: 'Layout', paint: 'Pintura', gc: 'Coleta de lixo', other: 'Outros' };

// buffer: Buffer devolvido por browser.stopTracing(). Devolve [{ kind, count, totalMs }] por totalMs decrescente.
export function summarizeTrace(buffer) {
  const parsed = JSON.parse(buffer.toString('utf8'));
  const events = (Array.isArray(parsed) ? parsed : parsed.traceEvents || []).filter((e) => e.ph === 'X');
  const tasks = events.filter((e) => e.name === 'RunTask' && e.dur >= 50000);
  const totals = {};
  for (const task of tasks) {
    const end = task.ts + task.dur;
    let best = null;
    for (const e of events) {
      if (e === task || e.pid !== task.pid || e.tid !== task.tid) continue;
      if (e.ts < task.ts || e.ts + e.dur > end || !KIND_OF.has(e.name)) continue;
      if (!best || e.dur > best.dur) best = e;
    }
    const kind = best ? KIND_OF.get(best.name) : 'other';
    totals[kind] = totals[kind] || { kind, count: 0, totalMs: 0 };
    totals[kind].count += 1;
    totals[kind].totalMs += task.dur / 1000;
  }
  return Object.values(totals)
    .map((t) => ({ ...t, totalMs: Math.round(t.totalMs * 10) / 10 }))
    .sort((a, b) => b.totalMs - a.totalMs);
}
