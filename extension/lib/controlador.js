// Controlador da coleta: a máquina de estados da extensão. Tudo o que toca o navegador entra
// por parâmetro (`chrome`, `WebSocketImpl`, relógio, `lerOpcoes`), então os testes usam dublês.
//
// Fases: parado → conectando → coletando → parando → parado | erro.
// Toda falha desfaz o que já foi feito (socket, sessão, depurador, script injetado, temporizadores).
import { Conexao, ErroSondagem } from './connection.js';
import { avaliarUrl } from './dominio.js';
import { montarAmostra } from './metrics.js';
import { codigoValido } from './opcoes.js';
import { LEITURA_DA_JANELA, PARAR_A_PAGINA, configDaPagina, montarExpressao } from './pagina.js';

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
  saiu_do_dominio: 'A aba saiu do domínio monitorado. A coleta foi encerrada.',
  recarregar: 'Recarregue a página (F5) para medir WebSocket e latência.',
  generico: 'Não foi possível iniciar o monitoramento. Tente de novo.',
};

const PRAZO_LEITURA_MS = 2_000; // uma página travada não pode prender a coleta
const PRAZO_LIMPEZA_MS = 1_000;

function mensagemDoErro(e) {
  return MENSAGENS[e?.codigo] ?? MENSAGENS.generico;
}

export function criarControlador({ chrome, WebSocketImpl, agora, timers, lerOpcoes, versao, pageInstrumentation }) {
  let fase = 'parado';
  let erro = null;
  /** A sessão em curso. `null` fora de `conectando`, `coletando` e `parando`. */
  let s = null;

  const comando = (atual, metodo, params) => chrome.debugger.sendCommand({ tabId: atual.tabId }, metodo, params);

  /** A promessa, com prazo: depois dele, rejeita e solta o temporizador. */
  function comPrazo(promessa, ms) {
    let id;
    const prazo = new Promise((_, rejeitar) => {
      id = timers.setTimeout(() => rejeitar(new Error('prazo')), ms);
    });
    return Promise.race([promessa, prazo]).finally(() => timers.clearTimeout(id));
  }

  // ---- instrumentação da página

  /**
   * Habilita os domínios, registra o script para os próximos documentos e o instala no atual.
   * Usada no início e ao reanexar: uma sessão nova do CDP não guarda o script registrado.
   */
  async function prepararPagina(atual, { reanexando = false } = {}) {
    await comando(atual, 'Performance.enable');
    await comando(atual, 'Page.enable');
    const arvore = await comando(atual, 'Page.getFrameTree');
    atual.frameId = arvore?.frameTree?.frame?.id ?? null;
    const registro = await comando(atual, 'Page.addScriptToEvaluateOnNewDocument', { source: atual.expressao });
    atual.scriptId = registro?.identifier ?? null;
    const r = await comando(atual, 'Runtime.evaluate', { expression: `${atual.expressao};document.readyState`, returnByValue: true });
    if (r?.exceptionDetails) throw new Error('falha ao instalar a instrumentação');
    // Instalada com a página ainda carregando: pegou os WebSockets desde o início, sem aviso.
    if (!reanexando) atual.avisoRecarga = r?.result?.value !== 'loading';
  }

  async function desinstalarPagina(atual) {
    try {
      await comPrazo(comando(atual, 'Runtime.evaluate', { expression: PARAR_A_PAGINA }), PRAZO_LIMPEZA_MS);
    } catch {
      /* a página pode já ter ido embora */
    }
    if (atual.scriptId) {
      try {
        await comPrazo(comando(atual, 'Page.removeScriptToEvaluateOnNewDocument', { identifier: atual.scriptId }), PRAZO_LIMPEZA_MS);
      } catch {
        /* idem */
      }
    }
  }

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
      await desinstalarPagina(atual); // com a aba ainda anexada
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

    const cfgPagina = configDaPagina(alvo.config);
    const atual = {
      tabId,
      opcoes,
      conexao: null,
      sessaoAberta: false,
      anexado: false,
      encerrando: false,
      temporizadores: [],
      t0: 0,
      ocupado: false,
      expressao: montarExpressao(pageInstrumentation, cfgPagina),
      scriptId: null,
      frameId: null,
      avisoRecarga: false,
      naLogin: emLogin(alvo.config, url),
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
      await prepararPagina(atual);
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
      // Métricas primeiro: se falharem, a janela da página continua acumulando e a próxima leitura cobre mais tempo.
      const metricas = await comando(atual, 'Performance.getMetrics');
      const leitura = await comPrazo(comando(atual, 'Runtime.evaluate', { expression: LEITURA_DA_JANELA, returnByValue: true }), PRAZO_LEITURA_MS);
      if (leitura?.exceptionDetails) throw new Error('página em troca');
      const texto = leitura?.result?.value;
      let janela = null;
      if (typeof texto === 'string') {
        janela = JSON.parse(texto);
        if (janela?.ws?.opens > 0 || janela?.ws?.messages > 0) atual.avisoRecarga = false;
      } else {
        // Sem `__sondagem` (documento restaurado, por exemplo): instala de novo e pede a recarga.
        await comando(atual, 'Runtime.evaluate', { expression: atual.expressao });
        atual.avisoRecarga = true;
      }
      if (!atual.encerrando) atual.conexao.adicionar(montarAmostra(metricas?.metrics, agora() - atual.t0, janela));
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

  // ---- navegação (design D4)

  // O trecho de login conta no endereço inteiro, inclusive o fragmento: há brokers com rota `#/login`.
  function emLogin(config, url) {
    return Boolean(config?.loginPath) && String(url).includes(config.loginPath);
  }

  function aoNavegar(atual, url, documentoNovo) {
    const alvo = avaliarUrl(url, atual.opcoes.dominios);
    if (!alvo.ok) {
      // Saiu do domínio: encerra sem enviar o endereço novo.
      encerrar('left_domain', { mensagem: MENSAGENS.saiu_do_dominio });
      return;
    }
    const t = agora() - atual.t0;
    if (documentoNovo) {
      atual.conexao.adicionar({ type: 'navigation', t, urlHost: alvo.host, urlPath: alvo.urlPath });
      atual.avisoRecarga = false; // o script já entrou no documento novo antes dos da página
    }
    const naLogin = emLogin(alvo.config, url);
    if (naLogin && !atual.naLogin) atual.conexao.adicionar({ type: 'status', t, value: 'session_expired' });
    atual.naLogin = naLogin;
  }

  function aoEventoDoDepurador(fonte, metodo, params) {
    const atual = s;
    if (!atual || atual.encerrando || fonte?.tabId !== atual.tabId || fase !== 'coletando') return;
    if (metodo === 'Page.frameNavigated') {
      const quadro = params?.frame;
      if (!quadro || quadro.parentId) return; // só o quadro principal: anúncios em iframes não contam
      atual.frameId = quadro.id ?? atual.frameId;
      // Página de erro de rede (`chrome-error://`): vale o endereço que se tentou abrir.
      aoNavegar(atual, quadro.unreachableUrl || quadro.url, true);
    } else if (metodo === 'Page.navigatedWithinDocument') {
      if (!atual.frameId || params?.frameId !== atual.frameId) return;
      aoNavegar(atual, params.url, false); // não troca o documento: só confere o trecho de login
    }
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
      avisos: fase === 'coletando' && s?.avisoRecarga ? [MENSAGENS.recarregar] : [],
    };
  }

  // ---- ouvintes (registrados de forma síncrona, no nível superior do service worker)

  function registrarListeners() {
    chrome.tabs.onRemoved.addListener((tabId) => {
      if (s && tabId === s.tabId) encerrar('tab_closed');
    });

    chrome.debugger.onEvent.addListener(aoEventoDoDepurador);

    chrome.debugger.onDetach.addListener(async (fonte, motivo) => {
      const atual = s;
      if (!atual || fonte.tabId !== atual.tabId || atual.encerrando) return;
      atual.anexado = false; // o Chrome já soltou a aba
      if (motivo === 'target_closed') return encerrar('tab_closed', { soltarAba: false });
      // O usuário cancelou na barra do Chrome: respeitamos e não reanexamos.
      if (motivo === 'canceled_by_user') return encerrar('detached', { soltarAba: false });
      // Outro motivo: uma tentativa; se falhar, encerra. A sessão nova do CDP precisa do script de novo.
      try {
        await chrome.debugger.attach({ tabId: atual.tabId }, '1.3');
        atual.anexado = true;
        await prepararPagina(atual, { reanexando: true });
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
