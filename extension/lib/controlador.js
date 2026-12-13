// Controlador da coleta: a máquina de estados da extensão. Tudo o que toca o navegador entra
// por parâmetro (`chrome`, `WebSocketImpl`, relógio, `lerOpcoes`), então os testes usam dublês.
//
// Fases: parado → conectando → coletando → parando → parado | erro.
// Toda falha desfaz o que já foi feito (socket, sessão, depurador, temporizadores).
import { Conexao, ErroSondagem } from './connection.js';
import { avaliarUrl } from './dominio.js';
import { montarAmostra } from './metrics.js';
import { codigoValido } from './opcoes.js';

export const MENSAGENS = {
  sem_pareamento: 'Digite o código de pareamento nas opções da extensão.',
  app_indisponivel: 'Não encontrei o Sondagem. Abra o aplicativo e tente de novo.',
  pairing_invalid: 'Código de pareamento inválido. Confira o código no aplicativo.',
  devtools: 'Feche o DevTools desta aba para iniciar o monitoramento.',
  protocol_mismatch: 'A extensão e o aplicativo têm versões incompatíveis. Atualize os dois.',
  invalid_message: 'O aplicativo recusou os dados enviados. Inicie o monitoramento de novo.',
  limit_exceeded: 'A sessão atingiu o limite de eventos e foi encerrada.',
  session_closed: 'A sessão foi encerrada no aplicativo.',
  conexao_perdida: 'A conexão com o Sondagem foi perdida. A coleta parou.',
  depuracao_interrompida: 'O Chrome interrompeu a depuração da aba. A coleta parou.',
  generico: 'Não foi possível iniciar o monitoramento. Tente de novo.',
};

function mensagemDoErro(e) {
  return MENSAGENS[e?.codigo] ?? MENSAGENS.generico;
}

export function criarControlador({ chrome, WebSocketImpl, agora, timers, lerOpcoes, versao }) {
  let fase = 'parado';
  let erro = null;
  /** A sessão em curso. `null` fora de `conectando`, `coletando` e `parando`. */
  let s = null;

  const cdp = (metodo, params) => chrome.debugger.sendCommand({ tabId: s.tabId }, metodo, params);

  // ---- encerramento (único caminho para desfazer tudo)

  async function encerrar(motivo, { mensagem = null, enviarStop = true, soltarAba = true } = {}) {
    const atual = s;
    if (!atual || atual.encerrando) return; // `tabs.onRemoved` e `onDetach` chegam juntos: encerra uma vez
    atual.encerrando = true;
    fase = 'parando';
    for (const id of atual.temporizadores) timers.clearInterval(id);
    atual.temporizadores = [];
    try {
      if (atual.conexao) {
        if (enviarStop && atual.sessaoAberta && !atual.conexao.morta) await atual.conexao.parar(motivo);
        else atual.conexao.fechar(1000);
      }
    } catch {
      /* o socket é fechado de qualquer jeito */
    }
    if (soltarAba && atual.anexado) {
      atual.anexado = false;
      try {
        await chrome.debugger.detach({ tabId: atual.tabId });
      } catch {
        /* a aba já pode ter sido fechada */
      }
    }
    s = null;
    erro = mensagem;
    fase = mensagem ? 'erro' : 'parado';
  }

  // ---- início

  async function iniciar({ tabId, url }) {
    if (fase !== 'parado' && fase !== 'erro') return estado(); // clique duplo
    fase = 'conectando';
    erro = null;
    const opcoes = await lerOpcoes();
    if (!codigoValido(opcoes.codigo)) return falhaAntesDeConectar(MENSAGENS.sem_pareamento);
    const alvo = avaliarUrl(url, opcoes.dominios);
    if (!alvo.ok) return falhaAntesDeConectar(alvo.mensagem);

    const atual = {
      tabId,
      conexao: null,
      sessaoAberta: false,
      anexado: false,
      encerrando: false,
      temporizadores: [],
      t0: 0,
      ocupado: false,
    };
    s = atual;
    atual.conexao = new Conexao({
      WebSocketImpl,
      url: `ws://127.0.0.1:${opcoes.porta}/monitor`,
      codigo: opcoes.codigo,
      versao,
      timers,
      onFechou: () => encerrar('connection_lost', { enviarStop: false, mensagem: MENSAGENS.conexao_perdida }),
      onErroServidor: ({ codigo }) => aoErroDoServidor(codigo),
    });

    try {
      await atual.conexao.abrir();
      await atual.conexao.iniciarSessao({
        host: alvo.host,
        urlPath: alvo.urlPath,
        label: alvo.host,
        priceSelector: alvo.config.priceSelector,
        wsUrlFilter: alvo.config.wsUrlFilter,
        sampleIntervalMs: opcoes.intervaloAmostraMs,
      });
      atual.sessaoAberta = true;
    } catch (e) {
      // Erro que não é do protocolo é defeito nosso: deixa rastro no console do service worker.
      if (!(e instanceof ErroSondagem)) console.error('[sondagem] falha inesperada ao iniciar:', e?.name, e?.message);
      await encerrar('error', { mensagem: mensagemDoErro(e), enviarStop: false });
      return estado();
    }
    if (atual.encerrando) return estado(); // aba fechada ou conexão perdida enquanto conectava

    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      atual.anexado = true;
      await cdp('Performance.enable');
    } catch {
      // A sessão já foi aberta no aplicativo: encerra com motivo `error`.
      await encerrar('error', { mensagem: MENSAGENS.devtools });
      return estado();
    }
    if (atual.encerrando) return estado();

    atual.t0 = agora();
    atual.temporizadores.push(timers.setInterval(() => amostrar(atual), opcoes.intervaloAmostraMs));
    atual.temporizadores.push(timers.setInterval(() => atual.conexao.fecharLote(), opcoes.intervaloEnvioMs));
    fase = 'coletando';
    return estado();
  }

  function falhaAntesDeConectar(mensagem) {
    erro = mensagem;
    fase = 'erro';
    return estado();
  }

  // ---- coleta

  async function amostrar(atual) {
    if (atual.ocupado || atual.encerrando) return; // a vez é pulada se a anterior ainda espera o CDP
    atual.ocupado = true;
    try {
      const r = await chrome.debugger.sendCommand({ tabId: atual.tabId }, 'Performance.getMetrics');
      if (!atual.encerrando) atual.conexao.adicionar(montarAmostra(r?.metrics, agora() - atual.t0));
    } catch {
      /* página em troca ou sem leitura: esta amostra é omitida e a coleta segue */
    } finally {
      atual.ocupado = false;
    }
  }

  function aoErroDoServidor(codigo) {
    const mensagem = MENSAGENS[codigo] ?? MENSAGENS.generico;
    if (codigo === 'limit_exceeded') return encerrar('error', { mensagem }); // a conexão segue viva: envia o stop
    return encerrar('error', { mensagem, enviarStop: false });
  }

  // ---- parar e estado

  async function parar() {
    await encerrar('user');
    return estado();
  }

  async function estado() {
    const opcoes = await lerOpcoes();
    let faseVisivel = fase;
    if (fase === 'parado' && !codigoValido(opcoes.codigo)) faseVisivel = 'sem_pareamento';
    return {
      fase: faseVisivel,
      mensagem: erro,
      tempoMs: fase === 'coletando' && s ? agora() - s.t0 : 0,
      eventosEnviados: s?.conexao?.eventosConfirmados ?? 0,
      avisos: [],
    };
  }

  // ---- ouvintes (registrados de forma síncrona, no nível superior do service worker)

  function registrarListeners() {
    chrome.tabs.onRemoved.addListener((tabId) => {
      if (s && tabId === s.tabId) encerrar('tab_closed');
    });

    chrome.debugger.onDetach.addListener(async (fonte, motivo) => {
      const atual = s;
      if (!atual || fonte.tabId !== atual.tabId || atual.encerrando) return;
      atual.anexado = false; // o Chrome já soltou a aba
      if (motivo === 'target_closed') return encerrar('tab_closed', { soltarAba: false });
      // O usuário cancelou na barra do Chrome: respeitamos e não reanexamos.
      if (motivo === 'canceled_by_user') return encerrar('detached', { soltarAba: false });
      // Outro motivo: uma tentativa; se falhar, encerra.
      try {
        await chrome.debugger.attach({ tabId: atual.tabId }, '1.3');
        atual.anexado = true;
        await cdp('Performance.enable');
      } catch {
        await encerrar('detached', { soltarAba: true, mensagem: MENSAGENS.depuracao_interrompida });
      }
    });

    chrome.runtime.onMessage.addListener((msg, _remetente, responder) => {
      tratar(msg).then(responder, () => responder({ erro: 'falha_interna' }));
      return true; // resposta assíncrona
    });
  }

  async function tratar(msg) {
    switch (msg?.cmd) {
      case 'estado':
        return estado();
      case 'iniciar':
        return iniciar({ tabId: msg.tabId, url: msg.url });
      case 'parar':
        return parar();
      default:
        return { erro: 'comando_desconhecido' };
    }
  }

  return { iniciar, parar, estado, registrarListeners };
}

export { ErroSondagem };
