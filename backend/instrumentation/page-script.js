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
  let pending = null; // medição de interação em andamento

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
    if (pending && pending.t0 !== null && pending.activityAt === null && pending.opts.selector &&
        pending.opts.event !== 'resize' && changeSeen()) {
      if (records.some((r) => touches(r, pending.opts.selector))) markActivity(t);
    }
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

  // --- Medição de interação (fase 6) ---
  // O texto fica só dentro da página, para comparação (regra D4 da fase 5).
  const textOf = (selector) => {
    try {
      const el = document.querySelector(selector);
      return el ? el.textContent : null;
    } catch { return null; }
  };

  const markActivity = (t) => {
    if (!pending || pending.activityAt !== null) return;
    const p = pending;
    p.activityAt = t;
    // dois quadros depois da mudança: o quadro que a contém já foi apresentado
    requestAnimationFrame(() => requestAnimationFrame(() => {
      p.doneAt = now();
      if (p.resolve) p.resolve();
    }));
  };

  // Com changeSelector, só vale atividade depois que o texto desse elemento mudar.
  const changeSeen = () => {
    if (!pending.opts.changeSelector) return true;
    if (!pending.changed && textOf(pending.opts.changeSelector) !== pending.baseline) pending.changed = true;
    return pending.changed;
  };

  const startTimer = () => { if (pending && pending.t0 === null) pending.t0 = now(); };
  window.addEventListener('pointerdown', startTimer, true);
  window.addEventListener('keydown', startTimer, true);
  window.addEventListener('resize', () => {
    if (pending && pending.opts.event === 'resize' && pending.t0 !== null) markActivity(now());
  });

  // Desenho em canvas conta como atividade quando o canvas está dentro da área observada.
  const hookDraw = (proto, names) => {
    if (!proto) return;
    for (const name of names) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function (...args) {
        if (pending && pending.opts.canvas && pending.t0 !== null && pending.activityAt === null) {
          try {
            const c = this.canvas;
            if (c && c.closest && c.closest(pending.opts.selector) && changeSeen()) markActivity(now());
          } catch {}
        }
        return original.apply(this, args);
      };
    }
  };
  hookDraw(window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype,
    ['fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'drawImage', 'putImageData', 'fillText']);
  hookDraw(window.WebGLRenderingContext && window.WebGLRenderingContext.prototype, ['drawArrays', 'drawElements']);
  hookDraw(window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype,
    ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']);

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
    // opts: { selector, canvas?: boolean, changeSelector?: string, startNow?: boolean, event?: 'resize' }
    arm(opts) {
      pending = {
        opts,
        t0: opts.startNow ? now() : null, // sem startNow, o relógio começa no próximo pointerdown/keydown
        activityAt: null,
        doneAt: null,
        resolve: null,
        changed: false,
        baseline: opts.changeSelector ? textOf(opts.changeSelector) : null,
      };
    },
    // Promise<{ durationMs } | null>
    result(timeoutMs) {
      const p = pending;
      if (!p) return Promise.resolve(null);
      const finish = () => {
        if (pending === p) pending = null;
        return p.doneAt !== null && p.t0 !== null ? { durationMs: p.doneAt - p.t0 } : null;
      };
      if (p.doneAt !== null) return Promise.resolve(finish());
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(finish()), timeoutMs);
        p.resolve = () => { clearTimeout(timer); resolve(finish()); };
      });
    },
    // Fecha os WebSockets acompanhados; devolve quantos fechou.
    closeSockets() {
      let closed = 0;
      for (const ws of Array.from(state.sockets)) {
        try { ws.close(); closed += 1; } catch {}
      }
      return closed;
    },
    // Horário da primeira atualização de preço depois de `t`, ou null.
    priceUpdateAfter(t) {
      for (const x of state.priceTimes) if (x > t) return x;
      return null;
    },
  };
}
