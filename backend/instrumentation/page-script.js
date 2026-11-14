// Injetada na página por context.addInitScript: NÃO pode usar imports nem variáveis de fora.
// Regra de privacidade: só devolve números, booleanos e null; nenhum texto da página sai daqui.
export function pageInstrumentation(cfg) {
  if (window.top !== window || window.__sondagem) return; // só o documento principal, uma vez
  const MAX = 20000; // teto de itens guardados por lista
  const now = () => performance.now(); // ms desde o início da navegação
  const push = (list, value) => { if (list.length < MAX) list.push(value); };

  const state = {
    wsMessageTimes: [], wsOpens: [], wsCloses: [], sockets: new Set(),
    priceTimes: [],
    latencies: [],   // { t, ms }
    longTasks: [],   // { start, duration }
    excluded: [],    // { from, to } — janelas de coleta de lixo forçada
    frames: { running: false, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 },
    watchers: {},    // nome -> { selector, rowSelector, times: [] }
  };
  let lastWs = null;
  let lastWsUsed = null;
  let suspendedAt = null;

  // 1. WebSocket: registra só horários; não lê o conteúdo.
  const NativeWebSocket = window.WebSocket;
  const wsMatches = (url) => !cfg.wsUrlFilter || String(url).includes(cfg.wsUrlFilter);
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args, newTarget) {
      const ws = Reflect.construct(target, args, newTarget);
      if (wsMatches(args[0])) {
        state.sockets.add(ws);
        ws.addEventListener('open', () => push(state.wsOpens, now()));
        ws.addEventListener('message', () => { lastWs = now(); push(state.wsMessageTimes, lastWs); });
        ws.addEventListener('close', () => { push(state.wsCloses, now()); state.sockets.delete(ws); });
      }
      return ws;
    },
  });

  // 2. DOM: um único MutationObserver no documento inteiro.
  const within = (node, selector) => {
    try {
      const el = node.nodeType === 1 ? node : node.parentElement;
      return Boolean(el) && Boolean(el.closest(selector));
    } catch { return false; }
  };
  const addedMatches = (record, selector) => {
    try {
      for (const n of record.addedNodes) {
        if (n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector))) return true;
      }
    } catch {}
    return false;
  };
  const touches = (record, selector) => within(record.target, selector) || addedMatches(record, selector);
  const priceHasText = () => {
    try {
      const el = document.querySelector(cfg.priceSelector);
      return Boolean(el) && el.textContent.trim().length > 0; // só o tamanho; o texto não sai daqui
    } catch { return false; }
  };

  new MutationObserver((records) => {
    const t = now();
    let price = false;
    const touched = new Set();
    for (const r of records) {
      if (cfg.priceSelector && !price && touches(r, cfg.priceSelector)) price = true;
      for (const name in state.watchers) {
        if (!touched.has(name) && touches(r, state.watchers[name].selector)) touched.add(name);
      }
    }
    for (const name of touched) push(state.watchers[name].times, t);
    if (price && priceHasText()) {
      push(state.priceTimes, t);
      // cada mensagem de WebSocket é usada no máximo uma vez; ignora diferenças acima de 2 s
      if (lastWs !== null && lastWs !== lastWsUsed && t - lastWs <= 2000) {
        push(state.latencies, { t, ms: t - lastWs });
        lastWsUsed = lastWs;
      }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });

  // 3. Tarefas longas (> 50 ms)
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) push(state.longTasks, { start: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {}

  // 4. Quadros
  const onFrame = (t) => {
    const f = state.frames;
    if (!f.running) return;
    if (f.paused) {
      f.last = null;
    } else {
      if (f.last !== null) {
        const gap = t - f.last;
        f.total += 1;
        if (gap > 33) f.dropped += 1;
        if (gap > f.maxGapMs) f.maxGapMs = gap;
      }
      f.last = t;
    }
    requestAnimationFrame(onFrame);
  };

  const percentile = (sorted, p) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null;
  const overlapsExcluded = (start, duration) =>
    state.excluded.some((w) => start <= w.to && start + duration >= w.from);
  const countRows = (name) => {
    const w = state.watchers[name];
    if (!w || !w.rowSelector) return null;
    try { return document.querySelectorAll(`${w.selector} ${w.rowSelector}`).length; } catch { return null; }
  };

  window.__sondagem = {
    now,
    startFrames() {
      const f = state.frames;
      Object.assign(f, { running: true, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 });
      requestAnimationFrame(onFrame);
    },
    stopFrames() { state.frames.running = false; },
    // Chamado antes/depois de uma coleta de lixo forçada: a pausa não conta como travamento.
    suspend() { suspendedAt = now(); state.frames.paused = true; },
    resume() {
      if (suspendedAt !== null) state.excluded.push({ from: suspendedAt, to: now() + 50 });
      suspendedAt = null;
      state.frames.paused = false;
    },
    watch(name, selector, rowSelector) {
      state.watchers[name] = { selector, rowSelector: rowSelector || null, times: [] };
    },
    // Só números. `since` em ms (mesma base de now()); 0 = desde o início.
    snapshot(since) {
      const s = since || 0;
      const lat = state.latencies.filter((l) => l.t >= s).map((l) => l.ms).sort((a, b) => a - b);
      const tasks = state.longTasks.filter((l) => l.start >= s && !overlapsExcluded(l.start, l.duration));
      const watchers = {};
      for (const name in state.watchers) {
        watchers[name] = {
          updates: state.watchers[name].times.filter((t) => t >= s).length,
          rows: countRows(name),
        };
      }
      return {
        nowMs: now(),
        ws: {
          messages: state.wsMessageTimes.filter((t) => t >= s).length,
          firstMessageMs: state.wsMessageTimes.length ? state.wsMessageTimes[0] : null,
          opens: state.wsOpens.length,
          closes: state.wsCloses.length,
        },
        price: {
          updates: state.priceTimes.filter((t) => t >= s).length,
          firstUpdateMs: state.priceTimes.length ? state.priceTimes[0] : null,
        },
        latency: {
          count: lat.length,
          p50: percentile(lat, 0.5),
          p95: percentile(lat, 0.95),
          max: lat.length ? lat[lat.length - 1] : null,
        },
        longTasks: {
          count: tasks.length,
          totalMs: tasks.reduce((sum, l) => sum + l.duration, 0),
          maxMs: tasks.reduce((max, l) => Math.max(max, l.duration), 0),
        },
        frames: { total: state.frames.total, dropped: state.frames.dropped, maxGapMs: state.frames.maxGapMs },
        watchers,
      };
    },
  };
}
