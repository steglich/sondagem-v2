// Executa o script de instrumentação como o Chrome o recebe: texto `(função)(cfg)` num contexto
// isolado, só com `window`, `document`, `performance` etc. falsos. Se o script usar algo de
// fora da função, o teste falha como falharia no navegador.
import vm from 'node:vm';
import { pageInstrumentation } from '../../backend/instrumentation/page-script.js';

export const FONTE = pageInstrumentation.toString();

/** Objetos criados dentro do `vm` têm outro protótipo: uma cópia JSON os torna comparáveis. */
export const plano = (x) => JSON.parse(JSON.stringify(x));

export function elemento(seletor, texto = '') {
  const el = {
    nodeType: 1,
    textContent: texto,
    parentElement: null,
    closest: (s) => (s === seletor ? el : null),
    matches: (s) => s === seletor,
    querySelector: () => null,
  };
  return el;
}

export function criarPagina({ fonte = FONTE } = {}) {
  const p = { agora: 0, rafs: [], timeouts: [], observadoresMutacao: [], observadoresPerformance: [], sockets: [], elementos: {}, ouvintes: {} };

  class WebSocketFalso {
    constructor(url) {
      this.url = url;
      this.ouvintes = {};
      this.fechado = false;
      p.sockets.push(this);
    }
    addEventListener(tipo, f) {
      (this.ouvintes[tipo] ??= []).push(f);
    }
    emitir(tipo) {
      (this.ouvintes[tipo] ?? []).forEach((f) => f({}));
    }
    close() {
      this.fechado = true;
      this.emitir('close');
    }
  }
  class MutationObserverFalso {
    constructor(cb) {
      this.cb = cb;
      this.ativo = false;
      p.observadoresMutacao.push(this);
    }
    observe() {
      this.ativo = true;
    }
    disconnect() {
      this.ativo = false;
    }
  }
  class PerformanceObserverFalso {
    constructor(cb) {
      this.cb = cb;
      this.ativo = false;
      p.observadoresPerformance.push(this);
    }
    observe() {
      this.ativo = true;
    }
    disconnect() {
      this.ativo = false;
    }
  }

  const sandbox = {
    performance: { now: () => p.agora },
    WebSocket: WebSocketFalso,
    MutationObserver: MutationObserverFalso,
    PerformanceObserver: PerformanceObserverFalso,
    requestAnimationFrame: (f) => p.rafs.push(f),
    setTimeout: (f, ms) => {
      const t = { f, quando: p.agora + ms, id: p.timeouts.length + 1 };
      p.timeouts.push(t);
      return t.id;
    },
    clearTimeout: (id) => {
      p.timeouts = p.timeouts.filter((t) => t.id !== id);
    },
    document: {
      hidden: false,
      querySelector: (s) => p.elementos[s] ?? null,
      querySelectorAll: () => [],
      addEventListener: (tipo, f) => (p.ouvintes[`doc:${tipo}`] ??= []).push(f),
    },
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.addEventListener = (tipo, f) => (p.ouvintes[tipo] ??= []).push(f);
  p.janela = sandbox;
  vm.createContext(sandbox);

  p.instalar = (cfg = {}) => vm.runInContext(`(${fonte})(${JSON.stringify(cfg)})`, sandbox);
  p.executar = (texto) => vm.runInContext(texto, sandbox);
  p.api = () => sandbox.__sondagem;
  p.WebSocketOriginal = WebSocketFalso;

  /** Avança o relógio sem desenhar quadros. */
  p.avancar = (ms) => {
    p.agora += ms;
    const vencidos = p.timeouts.filter((t) => t.quando <= p.agora);
    p.timeouts = p.timeouts.filter((t) => t.quando > p.agora);
    vencidos.forEach((t) => t.f());
  };
  /** Desenha um quadro `ms` depois do anterior. */
  p.quadro = (ms = 16) => {
    p.avancar(ms);
    const fila = p.rafs.splice(0);
    fila.forEach((f) => f(p.agora));
  };
  p.quadrosPendentes = () => p.rafs.length;

  p.disparar = (tipo, ev = {}) => (p.ouvintes[tipo] ?? []).forEach((f) => f(ev));
  p.mutacao = (...registros) => p.observadoresMutacao.filter((o) => o.ativo).forEach((o) => o.cb(registros));
  p.tarefaLonga = (start, duration) =>
    p.observadoresPerformance.filter((o) => o.ativo).forEach((o) => o.cb({ getEntries: () => [{ startTime: start, duration }] }));
  p.novoSocket = (url = 'wss://x/feed') => new sandbox.WebSocket(url);
  return p;
}
