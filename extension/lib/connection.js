// Conexão com o aplicativo (protocolo: fixtures/protocol e design D6/D7). Nada aqui conhece
// `chrome`: WebSocket e temporizadores entram por parâmetro, para testar sem navegador.

export const PRAZO_ACK_MS = 10_000;
export const PRAZO_CONEXAO_MS = 5_000;
export const PRAZO_RELATORIO_MS = 10_000;
export const MAX_EVENTOS_POR_LOTE = 60;
export const VERSAO_PROTOCOLO = 1;

export class ErroSondagem extends Error {
  /** `codigo`: um código do protocolo (`pairing_invalid`…) ou `app_indisponivel`, `tempo_esgotado`. */
  constructor(codigo, mensagem = codigo) {
    super(mensagem);
    this.name = 'ErroSondagem';
    this.codigo = codigo;
  }
}

// ---- construtores das mensagens (conferidos contra fixtures/protocol)

export function montarHello({ codigo, versao, retomar }) {
  const m = { type: 'hello', v: VERSAO_PROTOCOLO, pairingCode: codigo, extensionVersion: versao };
  if (retomar) m.resume = { sessionId: retomar.sessionId, resumeToken: retomar.resumeToken };
  return m;
}

/** Seletor vazio vira `""` e filtro vazio vira `null`, como o aplicativo espera. */
export function montarSessionStart({ host, urlPath, label = '', priceSelector = '', wsUrlFilter = '', sampleIntervalMs }) {
  return {
    type: 'session.start',
    host,
    urlPath,
    label,
    config: {
      priceSelector: priceSelector ?? '',
      wsUrlFilter: wsUrlFilter ? wsUrlFilter : null,
      sampleIntervalMs,
    },
  };
}

export const montarBatch = (seq, events) => ({ type: 'batch', seq, events });
export const montarStop = (reason) => ({ type: 'session.stop', reason });

// ---- conexão

export class Conexao {
  /**
   * @param {object} p
   * @param {Function} p.WebSocketImpl  construtor compatível com o WebSocket do navegador
   * @param {string} p.url              `ws://127.0.0.1:<porta>/monitor`
   * @param {string} p.codigo           código de pareamento
   * @param {string} p.versao           versão da extensão
   * @param {{setTimeout: Function, clearTimeout: Function}} p.timers
   * @param {(info: {codigo: number}) => void} [p.onFechou]       conexão caiu sem ser pedido
   * @param {(info: {codigo: string}) => void} [p.onErroServidor] `error` do aplicativo durante a sessão
   */
  constructor({ WebSocketImpl, url, codigo, versao, timers, onFechou, onErroServidor, prazoAckMs = PRAZO_ACK_MS }) {
    Object.assign(this, { WebSocketImpl, url, codigo, versao, timers, onFechou, onErroServidor, prazoAckMs });
    this.ws = null;
    this.sessionId = null;
    this.proximoSeq = 1;
    this.buffer = []; // eventos do lote ainda aberto
    this.fila = []; // lotes fechados, esperando a vez
    this.emVoo = null; // único lote enviado e ainda sem `ack`
    this.timerAck = null;
    this.esperas = []; // quem aguarda uma mensagem do aplicativo
    this.fechadaDeProposito = false;
    this.morta = false;
    this.eventosConfirmados = 0;
    this.ociosa = []; // resolve quando fila e voo esvaziam
  }

  // -- esperas por mensagens

  _aguardar(predicado, prazoMs, codigoPrazo) {
    return new Promise((resolve, reject) => {
      const espera = { predicado, resolve, reject, timer: null };
      espera.timer = this.timers.setTimeout(() => {
        this.esperas = this.esperas.filter((e) => e !== espera);
        reject(new ErroSondagem(codigoPrazo));
      }, prazoMs);
      this.esperas.push(espera);
    });
  }

  _resolverEsperas(msg) {
    for (const e of [...this.esperas]) {
      if (e.predicado(msg)) {
        this.timers.clearTimeout(e.timer);
        this.esperas = this.esperas.filter((x) => x !== e);
        e.resolve(msg);
      }
    }
  }

  _rejeitarEsperas(erro) {
    const pendentes = this.esperas;
    this.esperas = [];
    for (const e of pendentes) {
      this.timers.clearTimeout(e.timer);
      e.reject(erro);
    }
    return pendentes.length;
  }

  // -- ciclo da conexão

  /** Abre o socket e faz o `hello`. Resolve com o `welcome`. */
  async abrir() {
    const ws = new this.WebSocketImpl(this.url);
    this.ws = ws;
    ws.onmessage = (e) => this._aoReceber(e.data);
    ws.onclose = (e) => this._aoFechar(e);
    ws.onerror = () => {}; // o `close` que vem em seguida traz a causa
    await new Promise((resolve, reject) => {
      const prazo = this.timers.setTimeout(() => reject(new ErroSondagem('app_indisponivel')), PRAZO_CONEXAO_MS);
      ws.onopen = () => {
        this.timers.clearTimeout(prazo);
        resolve();
      };
      this._falhaAbertura = (erro) => {
        this.timers.clearTimeout(prazo);
        reject(erro);
      };
    }).finally(() => {
      this._falhaAbertura = null;
    });
    const esperaWelcome = this._aguardar((m) => m.type === 'welcome', PRAZO_CONEXAO_MS, 'app_indisponivel');
    this._enviar(montarHello({ codigo: this.codigo, versao: this.versao }));
    const welcome = await esperaWelcome;
    this.resumeToken = welcome.resumeToken;
    return welcome;
  }

  async iniciarSessao(dados) {
    const espera = this._aguardar((m) => m.type === 'session.started', PRAZO_CONEXAO_MS, 'tempo_esgotado');
    this._enviar(montarSessionStart(dados));
    const r = await espera;
    this.sessionId = r.sessionId;
    return r;
  }

  // -- eventos e lotes

  /** Acrescenta ao lote aberto; com 60 eventos, o lote fecha na hora. */
  adicionar(evento) {
    if (this.morta) return;
    this.buffer.push(evento);
    if (this.buffer.length >= MAX_EVENTOS_POR_LOTE) this.fecharLote();
  }

  /** Fecha o lote aberto: o `seq` é atribuído agora e o reenvio usa o mesmo número. */
  fecharLote() {
    if (this.morta || this.buffer.length === 0) return;
    this.fila.push({ seq: this.proximoSeq++, events: this.buffer });
    this.buffer = [];
    this._bombear();
  }

  _bombear() {
    if (this.morta || this.emVoo || this.fila.length === 0) {
      if (!this.emVoo && this.fila.length === 0) this._avisarOciosa();
      return;
    }
    this.emVoo = this.fila.shift();
    this._enviarEmVoo();
  }

  _enviarEmVoo() {
    this._enviar(montarBatch(this.emVoo.seq, this.emVoo.events));
    this.timerAck = this.timers.setTimeout(() => {
      // Sem `ack` no prazo: reenvia o mesmo lote.
      if (this.emVoo && !this.morta) this._enviarEmVoo();
    }, this.prazoAckMs);
  }

  _avisarOciosa() {
    const quem = this.ociosa;
    this.ociosa = [];
    quem.forEach((r) => r());
  }

  _aguardarOciosa(prazoMs) {
    if (!this.emVoo && this.fila.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const t = this.timers.setTimeout(resolve, prazoMs);
      this.ociosa.push(() => {
        this.timers.clearTimeout(t);
        resolve();
      });
    });
  }

  // -- encerramento

  /**
   * Fecha o lote aberto, espera os `ack`, envia `session.stop`, espera `report.ready` e fecha
   * o socket com 1000. Cada espera tem prazo; o socket é fechado de qualquer jeito.
   * @returns {Promise<{relatorioPronto: boolean}>}
   */
  async parar(motivo, { prazoMs = PRAZO_RELATORIO_MS } = {}) {
    let relatorioPronto = false;
    try {
      this.fecharLote();
      await this._aguardarOciosa(prazoMs);
      if (!this.morta && this.ws) {
        const espera = this._aguardar((m) => m.type === 'report.ready', prazoMs, 'tempo_esgotado');
        espera.catch(() => {}); // evita aviso se o socket cair antes
        this._enviar(montarStop(motivo));
        await espera;
        relatorioPronto = true;
      }
    } catch {
      // Sem resposta do aplicativo: seguimos e soltamos tudo mesmo assim.
    } finally {
      this.fechar(1000);
    }
    return { relatorioPronto };
  }

  fechar(codigo = 1000) {
    this.fechadaDeProposito = true;
    this._morrer();
    try {
      this.ws?.close(codigo);
    } catch {
      /* já fechado */
    }
  }

  _morrer() {
    this.morta = true;
    this.emVoo = null;
    this.fila = [];
    this.buffer = [];
    if (this.timerAck) this.timers.clearTimeout(this.timerAck);
    this.timerAck = null;
    this._rejeitarEsperas(new ErroSondagem('conexao_fechada'));
    this._avisarOciosa();
  }

  // -- entrada e saída

  _enviar(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  _aoReceber(texto) {
    let msg;
    try {
      msg = JSON.parse(texto);
    } catch {
      return;
    }
    if (msg.type === 'ack') return this._aoAck(msg);
    if (msg.type === 'error') return this._aoErro(msg.code);
    this._resolverEsperas(msg);
  }

  _aoAck(msg) {
    if (!this.emVoo || msg.seq !== this.emVoo.seq) return; // ack de um lote que já não espera
    this.timers.clearTimeout(this.timerAck);
    this.timerAck = null;
    this.eventosConfirmados += this.emVoo.events.length;
    this.emVoo = null;
    this._bombear();
  }

  _aoErro(codigo) {
    const erro = new ErroSondagem(codigo);
    const havia = this._rejeitarEsperas(erro);
    if (codigo === 'limit_exceeded') {
      // A conexão continua: a coleta para e o `session.stop` ainda pode ser enviado.
      this.emVoo = null;
      this.fila = [];
      this.buffer = [];
      if (this.timerAck) this.timers.clearTimeout(this.timerAck);
      this.timerAck = null;
      this._avisarOciosa();
    } else if (codigo === 'invalid_message') {
      // Reenviar daria o mesmo erro.
      this._morrer();
    }
    if (!havia) this.onErroServidor?.({ codigo });
  }

  _aoFechar(evento) {
    const eraEsperado = this.fechadaDeProposito;
    const codigo = evento?.code ?? 1006;
    this.morta = true;
    if (this.timerAck) this.timers.clearTimeout(this.timerAck);
    this.timerAck = null;
    this.emVoo = null;
    this.fila = [];
    // Falha antes do `open` (aplicativo fechado, origem recusada): `abrir()` trata; ninguém mais é avisado.
    const abrindo = Boolean(this._falhaAbertura);
    if (abrindo) this._falhaAbertura(new ErroSondagem('app_indisponivel'));
    const havia = this._rejeitarEsperas(new ErroSondagem(this.sessionId || this.resumeToken ? 'conexao_fechada' : 'app_indisponivel'));
    this._avisarOciosa();
    if (!eraEsperado && !havia && !abrindo) this.onFechou?.({ codigo });
  }
}
