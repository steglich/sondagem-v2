// Injetada na página (addInitScript no Playwright; CDP na extensão): NÃO pode usar imports nem
// variáveis de fora. A extensão a injeta como texto: `(função)(cfg)`.
// Regra de privacidade: só devolve números, booleanos e null; nenhum texto da página sai daqui.
//
// Duas formas de leitura: `snapshot(since)`, acumulada (usada pelo backend), e `takeWindow()`,
// só o intervalo desde a última chamada (usada pela extensão).
export function pageInstrumentation(cfgInicial) {
  if (window.top !== window) return; // só o documento principal
  // Já instalada neste documento: reinicia com a nova configuração, sem instalar outro proxy.
  if (window.__sondagem) { window.__sondagem.start(cfgInicial); return; }

  let cfg = cfgInicial || {};
  let ativo = false;
  const MAX = 20000; // teto de itens guardados por lista; ao atingir, descarta a metade mais antiga
  const now = () => performance.now(); // ms desde o início da navegação
  const push = (list, value) => {
    if (list.length >= MAX) list.splice(0, MAX / 2);
    list.push(value);
  };

  const novoEstado = () => ({
    wsMessageTimes: [], wsOpens: [], wsCloses: [],
    priceTimes: [],
    latencies: [],   // { t, ms }
    longTasks: [],   // { start, duration }
    excluded: [],    // { from, to } — janelas de coleta de lixo forçada
    frames: { running: false, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 },
    watchers: {},    // nome -> { selector, rowSelector, times: [] }
  });
  // Acumuladores da janela de takeWindow: zerados a cada leitura. Contam na chegada, não por
  // horário, para uma tarefa longa entregue depois da leitura não se perder.
  const novaJanela = () => ({
    wsMessages: 0, wsOpens: 0, wsCloses: 0, priceUpdates: 0,
    latencies: [], longTasks: { count: 0, totalMs: 0, maxMs: 0 },
    frames: { total: 0, dropped: 0, maxGapMs: 0 }, watchers: {},
  });

  let state = novoEstado();
  let janela = novaJanela();
  let firstMessageMs = null; // em variáveis próprias: continuam corretos depois do descarte
  let firstUpdateMs = null;
  let lastWs = null;
  let lastWsUsed = null;
  let suspendedAt = null;
  let inicioMs = 0;       // tarefas longas anteriores a este instante não contam
  let loopVivo = false;   // há um laço de requestAnimationFrame agendado
  let pending = null; // medição de interação em andamento
  const sockets = new Map(); // WebSocket -> url (só o que a configuração precisar para filtrar)

  // 1. WebSocket: registra só horários; não lê o conteúdo. Os ouvintes entram em todos os
  // sockets e o filtro é aplicado na hora do evento, lendo a configuração atual.
  const NativeWebSocket = window.WebSocket;
  const wsMatches = (url) => !cfg.wsUrlFilter || String(url).includes(cfg.wsUrlFilter);
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args, newTarget) {
      const ws = Reflect.construct(target, args, newTarget);
      const url = args[0];
      sockets.set(ws, url);
      ws.addEventListener('open', () => {
        if (!ativo || !wsMatches(url)) return;
        push(state.wsOpens, now());
        janela.wsOpens += 1;
      });
      ws.addEventListener('message', () => {
        if (!ativo || !wsMatches(url)) return;
        lastWs = now();
        if (firstMessageMs === null) firstMessageMs = lastWs;
        push(state.wsMessageTimes, lastWs);
        janela.wsMessages += 1;
      });
      ws.addEventListener('close', () => {
        sockets.delete(ws);
        if (!ativo || !wsMatches(url)) return;
        push(state.wsCloses, now());
        janela.wsCloses += 1;
      });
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

  const mutationObserver = new MutationObserver((records) => {
    if (!ativo) return;
    const t = now();
    let price = false;
    const touched = new Set();
    for (const r of records) {
      if (cfg.priceSelector && !price && touches(r, cfg.priceSelector)) price = true;
      for (const name in state.watchers) {
        if (!touched.has(name) && touches(r, state.watchers[name].selector)) touched.add(name);
      }
    }
    for (const name of touched) {
      push(state.watchers[name].times, t);
      janela.watchers[name] = (janela.watchers[name] || 0) + 1;
    }
    if (pending && pending.t0 !== null && pending.activityAt === null && pending.opts.selector &&
        pending.opts.event !== 'resize' && changeSeen()) {
      if (records.some((r) => touches(r, pending.opts.selector))) markActivity(t);
    }
    if (price && priceHasText()) {
      push(state.priceTimes, t);
      janela.priceUpdates += 1;
      if (firstUpdateMs === null) firstUpdateMs = t;
      // cada mensagem de WebSocket é usada no máximo uma vez; ignora diferenças acima de 2 s
      if (lastWs !== null && lastWs !== lastWsUsed && t - lastWs <= 2000) {
        push(state.latencies, { t, ms: t - lastWs });
        push(janela.latencies, t - lastWs);
        lastWsUsed = lastWs;
      }
    }
  });
  const observarDom = () => mutationObserver.observe(document, { subtree: true, childList: true, characterData: true });

  // 3. Tarefas longas (> 50 ms)
  const overlapsExcluded = (start, duration) =>
    state.excluded.some((w) => start <= w.to && start + duration >= w.from) ||
    (suspendedAt !== null && start + duration >= suspendedAt);
  let perfObserver = null;
  try {
    perfObserver = new PerformanceObserver((list) => {
      if (!ativo) return;
      for (const e of list.getEntries()) {
        if (e.startTime < inicioMs) continue; // anterior ao início da coleta
        push(state.longTasks, { start: e.startTime, duration: e.duration });
        if (!overlapsExcluded(e.startTime, e.duration)) {
          const j = janela.longTasks;
          j.count += 1;
          j.totalMs += e.duration;
          j.maxMs = Math.max(j.maxMs, e.duration);
        }
      }
    });
  } catch {}
  const observarTarefas = () => {
    try { if (perfObserver) perfObserver.observe({ type: 'longtask', buffered: true }); } catch {}
  };

  // 4. Quadros
  const onFrame = (t) => {
    const f = state.frames;
    if (!f.running) { loopVivo = false; return; }
    if (f.paused) {
      f.last = null;
    } else {
      if (f.last !== null) {
        const gap = t - f.last;
        f.total += 1;
        janela.frames.total += 1;
        if (gap > 33) { f.dropped += 1; janela.frames.dropped += 1; }
        if (gap > f.maxGapMs) f.maxGapMs = gap;
        if (gap > janela.frames.maxGapMs) janela.frames.maxGapMs = gap;
      }
      f.last = t;
    }
    requestAnimationFrame(onFrame);
  };
  // Aba oculta não roda requestAnimationFrame: sem isto, a volta viraria um quadro gigante.
  document.addEventListener('visibilitychange', () => { state.frames.last = null; });

  const percentile = (sorted, p) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null;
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

  // Monta o resultado de uma leitura. `de`: listas acumuladas filtradas por `s`, ou null para a janela.
  const montarLeitura = (dados) => ({
    nowMs: now(),
    ws: { ...dados.ws, firstMessageMs },
    price: { updates: dados.priceUpdates, firstUpdateMs },
    latency: {
      count: dados.lat.length,
      p50: percentile(dados.lat, 0.5),
      p95: percentile(dados.lat, 0.95),
      max: dados.lat.length ? dados.lat[dados.lat.length - 1] : null,
    },
    longTasks: dados.longTasks,
    frames: dados.frames,
    watchers: dados.watchers,
  });

  const api = {
    now,
    startFrames() {
      const f = state.frames;
      Object.assign(f, { running: true, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 });
      janela.frames = { total: 0, dropped: 0, maxGapMs: 0 };
      // O laço só é criado se não houver um agendado (stopFrames seguido de startFrames antes do quadro).
      if (!loopVivo) { loopVivo = true; requestAnimationFrame(onFrame); }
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
      return montarLeitura({
        ws: {
          messages: state.wsMessageTimes.filter((t) => t >= s).length,
          opens: state.wsOpens.length,
          closes: state.wsCloses.length,
        },
        priceUpdates: state.priceTimes.filter((t) => t >= s).length,
        lat,
        longTasks: {
          count: tasks.length,
          totalMs: tasks.reduce((sum, l) => sum + l.duration, 0),
          maxMs: tasks.reduce((max, l) => Math.max(max, l.duration), 0),
        },
        frames: { total: state.frames.total, dropped: state.frames.dropped, maxGapMs: state.frames.maxGapMs },
        watchers,
      });
    },
    // Só o intervalo desde a última chamada, no mesmo formato de `snapshot`. Zera os contadores
    // da janela (inclusive os de quadros), sem mexer em `frames.last`.
    takeWindow() {
      const j = janela;
      janela = novaJanela();
      const watchers = {};
      for (const name in state.watchers) {
        watchers[name] = { updates: j.watchers[name] || 0, rows: countRows(name) };
      }
      return montarLeitura({
        ws: { messages: j.wsMessages, opens: j.wsOpens, closes: j.wsCloses },
        priceUpdates: j.priceUpdates,
        lat: j.latencies.slice().sort((a, b) => a - b),
        longTasks: j.longTasks,
        frames: j.frames,
        watchers,
      });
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
    // 'none' (nada marcado, ou a página mudou), 'waiting' (marcada, sem gesto), 'started'
    // (gesto feito, esperando a mudança) ou 'done'.
    actionState() {
      if (!pending) return 'none';
      if (pending.doneAt !== null) return 'done';
      return pending.t0 === null ? 'waiting' : 'started';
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
    // Fecha os WebSockets acompanhados (os que casam com o filtro); devolve quantos fechou.
    closeSockets() {
      let closed = 0;
      for (const [ws, url] of Array.from(sockets)) {
        if (!wsMatches(url)) continue;
        try { ws.close(); closed += 1; } catch {}
      }
      return closed;
    },
    // Horário da primeira atualização de preço depois de `t`, ou null.
    priceUpdateAfter(t) {
      for (const x of state.priceTimes) if (x > t) return x;
      return null;
    },
    // Reinicia no mesmo documento, com outra configuração. O proxy de WebSocket e os ganchos
    // continuam os mesmos: só o estado e os observadores são refeitos.
    start(novaCfg) {
      cfg = novaCfg || {};
      state = novoEstado();
      janela = novaJanela();
      firstMessageMs = null; firstUpdateMs = null; lastWs = null; lastWsUsed = null;
      suspendedAt = null; pending = null;
      inicioMs = now();
      ativo = true;
      observarDom();
      observarTarefas();
      if (cfg.listSelector) api.watch('list', cfg.listSelector, cfg.rowSelector);
      if (cfg.iniciarQuadros) api.startFrames();
    },
    // Encerra a coleta: desconecta os observadores e esvazia as listas. A API e o proxy de
    // WebSocket ficam (inertes), para uma nova injeção não instalar um segundo proxy.
    stop() {
      ativo = false;
      mutationObserver.disconnect();
      if (perfObserver) perfObserver.disconnect();
      state.frames.running = false;
      state = novoEstado();
      janela = novaJanela();
      sockets.clear();
      pending = null;
    },
  };
  window.__sondagem = api;
  api.start(cfg);
}
