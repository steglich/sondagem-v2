// Dublês: WebSocket falso com um "aplicativo" programável, temporizadores falsos e `chrome` falso.

import { LEITURA_DA_JANELA, PARAR_A_PAGINA } from '../lib/pagina.js';

export class RelogioFalso {
  constructor() {
    this.agoraMs = 1_000_000;
    this.proximoId = 1;
    this.tarefas = new Map();
  }

  agora = () => this.agoraMs;

  setTimeout = (fn, ms) => this._agendar(fn, ms, false);
  setInterval = (fn, ms) => this._agendar(fn, ms, true);
  clearTimeout = (id) => this.tarefas.delete(id);
  clearInterval = (id) => this.tarefas.delete(id);

  _agendar(fn, ms, repete) {
    const id = this.proximoId++;
    this.tarefas.set(id, { fn, ms, repete, quando: this.agoraMs + ms });
    return id;
  }

  get ativos() {
    return this.tarefas.size;
  }

  get timers() {
    return {
      setTimeout: this.setTimeout,
      clearTimeout: this.clearTimeout,
      setInterval: this.setInterval,
      clearInterval: this.clearInterval,
    };
  }

  /** Avança o tempo disparando o que vencer, deixando as promessas andarem entre os disparos. */
  async avancar(ms) {
    const alvo = this.agoraMs + ms;
    for (;;) {
      await esvaziar();
      const vencidas = [...this.tarefas.entries()].filter(([, t]) => t.quando <= alvo).sort((a, b) => a[1].quando - b[1].quando);
      if (vencidas.length === 0) break;
      const [id, t] = vencidas[0];
      this.agoraMs = Math.max(this.agoraMs, t.quando);
      if (t.repete) t.quando += t.ms;
      else this.tarefas.delete(id);
      t.fn();
    }
    this.agoraMs = alvo;
    await esvaziar();
  }
}

export async function esvaziar() {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

/** O aplicativo do outro lado: responde como o servidor real, e cada comportamento pode ser trocado. */
export class AppFalso {
  constructor() {
    this.recebidas = [];
    this.sockets = [];
    this.recusarConexao = false;
    this.responderAck = true;
    this.erroNoHello = null; // por exemplo 'pairing_invalid'
    this.versaoAceita = 1;
    this.sessaoId = '3f2a9c1e-5b7d-4e21-9a10-0c6f7d8e9a11';
    this.responderStop = true;
    this.erroNoBatch = null;
  }

  get WebSocketImpl() {
    const app = this;
    return class WebSocketFalso {
      constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.enviadas = [];
        this.fechou = null;
        app.sockets.push(this);
        queueMicrotask(() => {
          if (app.recusarConexao) {
            this.readyState = 3;
            this.onclose?.({ code: 1006 });
          } else {
            this.readyState = 1;
            this.onopen?.({});
          }
        });
      }

      send(texto) {
        const msg = JSON.parse(texto);
        this.enviadas.push(msg);
        app.recebidas.push(msg);
        queueMicrotask(() => app._responder(this, msg));
      }

      close(codigo = 1000) {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.fechou = codigo;
        queueMicrotask(() => this.onclose?.({ code: codigo }));
      }

      _receber(obj) {
        this.onmessage?.({ data: JSON.stringify(obj) });
      }
    };
  }

  get aberto() {
    return this.sockets.filter((s) => s.readyState === 1);
  }

  tipos() {
    return this.recebidas.map((m) => m.type);
  }

  lotes() {
    return this.recebidas.filter((m) => m.type === 'batch');
  }

  _responder(ws, msg) {
    if (ws.readyState !== 1) return;
    switch (msg.type) {
      case 'hello':
        if (msg.v !== this.versaoAceita) return ws._receber({ type: 'error', code: 'protocol_mismatch', message: 'x' });
        if (this.erroNoHello) return ws._receber({ type: 'error', code: this.erroNoHello, message: 'x' });
        return ws._receber({ type: 'welcome', v: 1, appVersion: '0.1.0', resumeToken: 'b7c9' });
      case 'session.start':
        return ws._receber({ type: 'session.started', sessionId: this.sessaoId, startedAt: '2026-12-13T14:00:00.000Z' });
      case 'batch':
        if (this.erroNoBatch) return ws._receber({ type: 'error', code: this.erroNoBatch, message: 'x' });
        if (this.responderAck) ws._receber({ type: 'ack', seq: msg.seq });
        return;
      case 'session.stop':
        if (this.responderStop) ws._receber({ type: 'report.ready', sessionId: this.sessaoId, status: 'done' });
        return;
    }
  }
}

export const JANELA_PADRAO = {
  nowMs: 1,
  ws: { messages: 3, firstMessageMs: 1, opens: 1, closes: 0 },
  price: { updates: 2, firstUpdateMs: 1 },
  latency: { count: 1, p50: 30, p95: 30, max: 30 },
  longTasks: { count: 1, totalMs: 60, maxMs: 60 },
  frames: { total: 59, dropped: 1, maxGapMs: 40 },
  watchers: {},
};

/** `chrome` falso, com o que a extensão usa. Registra os parâmetros de cada comando. */
export function chromeFalso({ metricas, falhaAttach, falhaEnable } = {}) {
  const ouvintes = { onRemoved: [], onDetach: [], onEvent: [], onMessage: [] };
  const chamadas = [];
  const anexados = new Set();
  const baseMetricas = metricas ?? [
    { name: 'JSHeapUsedSize', value: 52_428_800 },
    { name: 'JSHeapTotalSize', value: 104_857_600 },
    { name: 'Nodes', value: 1000 },
    { name: 'LayoutCount', value: 10 },
    { name: 'RecalcStyleCount', value: 20 },
  ];
  const chrome = {
    chamadas,
    anexados,
    falhaAttach,
    falhaEnable,
    metricas: baseMetricas,
    falhaMetricas: false,
    janela: JANELA_PADRAO, // o que `takeWindow()` devolve; `null` simula página sem a instrumentação
    exceptionNaLeitura: false,
    leituraLenta: null, // promessa que atrasa a leitura da janela
    readyState: 'complete',
    scripts: [], // fontes registradas para os próximos documentos
    instalacoes: [], // expressões executadas no documento atual
    debugger: {
      attach: async ({ tabId }, versao) => {
        chamadas.push(['attach', tabId, versao]);
        if (chrome.falhaAttach) throw new Error(chrome.falhaAttach);
        anexados.add(tabId);
      },
      detach: async ({ tabId }) => {
        chamadas.push(['detach', tabId]);
        anexados.delete(tabId);
      },
      sendCommand: async ({ tabId }, metodo, params) => {
        chamadas.push(['cmd', tabId, metodo, params]);
        switch (metodo) {
          case 'Performance.enable':
            if (chrome.falhaEnable) throw new Error(chrome.falhaEnable);
            return {};
          case 'Performance.getMetrics':
            if (chrome.falhaMetricas) throw new Error('Cannot access a chrome:// URL');
            return { metrics: chrome.metricas };
          case 'Page.getFrameTree':
            return { frameTree: { frame: { id: 'F1' } } };
          case 'Page.addScriptToEvaluateOnNewDocument':
            chrome.scripts.push(params.source);
            return { identifier: `script-${chrome.scripts.length}` };
          case 'Runtime.evaluate': {
            const e = params.expression;
            if (e === LEITURA_DA_JANELA) {
              if (chrome.leituraLenta) await chrome.leituraLenta;
              if (chrome.exceptionNaLeitura) return { exceptionDetails: { text: 'Execution context was destroyed' } };
              return { result: { value: chrome.janela === null ? null : JSON.stringify(chrome.janela) } };
            }
            if (e === PARAR_A_PAGINA) return { result: {} };
            chrome.instalacoes.push(e);
            return { result: { value: e.endsWith('document.readyState') ? chrome.readyState : undefined } };
          }
          default:
            return {};
        }
      },
      onDetach: { addListener: (f) => ouvintes.onDetach.push(f) },
      onEvent: { addListener: (f) => ouvintes.onEvent.push(f) },
    },
    tabs: { onRemoved: { addListener: (f) => ouvintes.onRemoved.push(f) } },
    runtime: { onMessage: { addListener: (f) => ouvintes.onMessage.push(f) } },
    // gatilhos dos testes
    disparar: {
      tabRemovida: (tabId) => ouvintes.onRemoved.forEach((f) => f(tabId, {})),
      desanexado: (tabId, motivo) => {
        anexados.delete(tabId);
        ouvintes.onDetach.forEach((f) => f({ tabId }, motivo));
      },
      evento: (tabId, metodo, params) => ouvintes.onEvent.forEach((f) => f({ tabId }, metodo, params)),
      mensagem: (msg) =>
        new Promise((resolve) => {
          const resposta = (r) => resolve(r);
          const usou = ouvintes.onMessage.map((f) => f(msg, {}, resposta));
          if (!usou.some(Boolean)) resolve(undefined);
        }),
    },
  };
  return chrome;
}
