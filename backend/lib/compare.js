import { round } from './stats.js';

const LOAD_METRICS = ['ttfbMs', 'fcpMs', 'domContentLoadedMs', 'loadMs', 'heapMB', 'domNodes'];
const CONFIG_LABELS = {
  loadRepeats: 'repetições do carregamento',
  leakIterations: 'ações do vazamento',
  actionSelector: 'seletor da ação',
  leakThresholdMB: 'limite (MB por ação)',
};

export function compareRuns(a, b) {
  const warnings = [];
  if (a.scenarios.join(',') !== b.scenarios.join(',')) {
    warnings.push(`Os testes escolhidos são diferentes (A: ${a.scenarios.join(', ')}; B: ${b.scenarios.join(', ')}).`);
  }
  for (const [key, label] of Object.entries(CONFIG_LABELS)) {
    const va = a.config[key];
    const vb = b.config[key];
    if (va !== undefined && vb !== undefined && va !== vb) {
      warnings.push(`Configuração diferente: ${label} (A: ${va}; B: ${vb}).`);
    }
  }

  let load = null;
  const ma = a.results.load && a.results.load.median;
  const mb = b.results.load && b.results.load.median;
  if (ma && mb) {
    load = {};
    for (const key of LOAD_METRICS) {
      const va = ma[key];
      const vb = mb[key];
      const ok = typeof va === 'number' && typeof vb === 'number' && va !== 0;
      load[key] = { a: va ?? null, b: vb ?? null, deltaPct: ok ? round(((vb - va) / va) * 100, 1) : null };
    }
  }

  let leak = null;
  const la = a.results.leak;
  const lb = b.results.leak;
  if (la && lb && typeof la.slopeMBPerIteration === 'number' && typeof lb.slopeMBPerIteration === 'number') {
    leak = {
      slopeA: la.slopeMBPerIteration,
      slopeB: lb.slopeMBPerIteration,
      slopeDeltaMBPerIteration: round(lb.slopeMBPerIteration - la.slopeMBPerIteration, 4),
      verdictA: la.verdict,
      verdictB: lb.verdict,
    };
  }

  return { a, b, diff: { load, leak }, warnings };
}
