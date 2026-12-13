// Etapa 5: injeção da instrumentação (D1), campos da amostra (5.3) e navegação (5.4, D4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageInstrumentation } from '../../backend/instrumentation/page-script.js';
import { criarControlador, MENSAGENS } from '../lib/controlador.js';
import { PARAR_A_PAGINA } from '../lib/pagina.js';
import { PADRAO } from '../lib/opcoes.js';
import { AppFalso, JANELA_PADRAO, RelogioFalso, chromeFalso } from './helpers.js';
import { criarPagina, plano } from './pagina-falsa.js';

const DOMINIO = {
  dominio: '127.0.0.1', priceSelector: '#preco', wsUrlFilter: '/feed', listSelector: '#lista', rowSelector: 'tr', loginPath: '',
};
const OPCOES = { ...PADRAO, codigo: 'K7F2-9QXM', dominios: [DOMINIO, { ...DOMINIO, dominio: 'corretora.com.br', loginPath: '/login' }] };
const ABA = { tabId: 7, url: 'http://127.0.0.1:4300/cotacoes?x=1#y' };
const ABA_CORRETORA = { tabId: 7, url: 'https://www.corretora.com.br/cotacoes' };

function ambiente({ opcoes = OPCOES, chrome = chromeFalso() } = {}) {
  const app = new AppFalso();
  const relogio = new RelogioFalso();
  const ctl = criarControlador({
    chrome, WebSocketImpl: app.WebSocketImpl, agora: relogio.agora, timers: relogio.timers,
    lerOpcoes: async () => opcoes, versao: '0.2.0', pageInstrumentation,
  });
  ctl.registrarListeners();
  return { ctl, app, chrome, relogio };
}

const eventosEnviados = (app) => app.lotes().flatMap((l) => l.events);
const quadroPrincipal = (url, extra = {}) => ({ frame: { id: 'F1', url, ...extra } });
const navegar = (env, url, extra) => env.chrome.disparar.evento(7, 'Page.frameNavigated', quadroPrincipal(url, extra));
const comandos = (chrome, nome) => chrome.chamadas.filter((c) => c[0] === 'cmd' && c[2] === nome);

// ---- 5.3: injeção e amostra

test('injeção: o script entra nos próximos documentos e no atual, com a configuração', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  assert.equal(env.chrome.scripts.length, 1);
  assert.equal(comandos(env.chrome, 'Page.addScriptToEvaluateOnNewDocument').length, 1);
  assert.equal(env.chrome.instalacoes.length, 1);
  // O texto injetado, executado numa página falsa, instala a instrumentação com a configuração certa.
  const p = criarPagina();
  p.executar(env.chrome.scripts[0]);
  assert.ok(p.api(), 'instalou __sondagem');
  assert.equal(p.quadrosPendentes(), 1, 'quadros ligados desde a instalação');
  p.novoSocket('wss://x/chat').emitir('message');
  p.novoSocket('wss://x/feed').emitir('message');
  assert.equal(plano(p.api().takeWindow()).ws.messages, 1, 'filtro /feed da configuração do domínio');
  await env.ctl.parar();
});

test('o texto injetado leva só seletores, filtro e início dos quadros', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  const fonte = env.chrome.scripts[0];
  const cfg = JSON.parse(fonte.slice(fonte.lastIndexOf('})(') + 3, -1));
  assert.deepEqual(cfg, { priceSelector: '#preco', iniciarQuadros: true, wsUrlFilter: '/feed', listSelector: '#lista', rowSelector: 'tr' });
  assert.ok(!fonte.includes('K7F2-9QXM'), 'o código de pareamento não vai para a página');
  assert.ok(!fonte.includes('47823'), 'a porta não vai para a página');
  await env.ctl.parar();
});

test('a amostra leva os campos da página, na ordem certa de leitura (métricas antes da janela)', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(1_000);
  await env.ctl.parar();
  const a = eventosEnviados(env.app).find((e) => e.type === 'sample');
  assert.deepEqual(a.ws, { messages: 3, opens: 1, closes: 0 });
  assert.deepEqual(a.price, { updates: 2 });
  assert.deepEqual(a.latency, { count: 1, p50: 30, p95: 30, max: 30 });
  assert.deepEqual(a.longTasks, { count: 1, totalMs: 60, maxMs: 60 });
  assert.deepEqual(a.frames, { total: 59, dropped: 1, maxGapMs: 40 });
  const ordem = env.chrome.chamadas.filter((c) => c[0] === 'cmd').map((c) => c[2]);
  assert.ok(ordem.indexOf('Performance.getMetrics') < ordem.indexOf('Runtime.evaluate', ordem.indexOf('Performance.getMetrics')));
});

test('texto vindo de takeWindow() é descartado: nada da página chega ao aplicativo', async () => {
  const env = ambiente();
  env.chrome.janela = {
    ...JANELA_PADRAO,
    ws: { messages: '123.456.789-09', opens: 1, closes: 0, cpf: '123.456.789-09' },
    price: { updates: 2, saldo: 'R$ 98.765,43' },
    segredo: 'R$ 98.765,43',
  };
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(3_000);
  await env.ctl.parar();
  const enviado = JSON.stringify(env.app.recebidas);
  for (const proibido of ['123.456.789-09', '98.765', 'saldo', 'cpf', 'segredo']) assert.ok(!enviado.includes(proibido), proibido);
  const a = eventosEnviados(env.app).find((e) => e.type === 'sample');
  assert.equal(a.ws, null);
  assert.deepEqual(a.price, { updates: 2 });
});

test('página em troca (exceção na leitura): a amostra é omitida e a coleta segue', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.exceptionNaLeitura = true;
  await env.relogio.avancar(3_000);
  env.chrome.exceptionNaLeitura = false;
  await env.relogio.avancar(2_000);
  await env.ctl.parar();
  assert.equal(eventosEnviados(env.app).filter((e) => e.type === 'sample').length, 2);
});

test('se as métricas falham, a janela da página não é lida (continua acumulando)', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  const antes = comandos(env.chrome, 'Runtime.evaluate').length;
  env.chrome.falhaMetricas = true;
  await env.relogio.avancar(3_000);
  assert.equal(comandos(env.chrome, 'Runtime.evaluate').length, antes, 'nenhuma leitura de takeWindow');
  await env.ctl.parar();
});

test('leitura lenta: o prazo de 2 s libera a coleta e a amostra é omitida', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.leituraLenta = new Promise(() => {}); // nunca responde
  await env.relogio.avancar(2_500);
  env.chrome.leituraLenta = null;
  await env.relogio.avancar(3_000);
  await env.ctl.parar();
  const ts = eventosEnviados(env.app).filter((e) => e.type === 'sample').map((e) => e.t);
  assert.deepEqual(ts, [4_000, 5_000], 'a trava liberou aos 3 s e as leituras seguintes voltaram');
});

test('documento sem a instrumentação (restaurado do histórico): instala de novo e pede a recarga', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  const antes = env.chrome.instalacoes.length;
  env.chrome.janela = null;
  await env.relogio.avancar(1_000);
  assert.equal(env.chrome.instalacoes.length, antes + 1);
  assert.deepEqual((await env.ctl.estado()).avisos, [MENSAGENS.recarregar]);
  await env.ctl.parar();
});

test('ao encerrar: stop() na página e script removido, antes de soltar a aba', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.ctl.parar();
  const ordem = env.chrome.chamadas.map((c) => (c[0] === 'cmd' ? c[2] : c[0]));
  const iStop = env.chrome.chamadas.findIndex((c) => c[2] === 'Runtime.evaluate' && c[3]?.expression === PARAR_A_PAGINA);
  const iRemove = ordem.indexOf('Page.removeScriptToEvaluateOnNewDocument');
  const iDetach = ordem.indexOf('detach');
  assert.ok(iStop >= 0 && iRemove > iStop && iDetach > iRemove, ordem.join(' > '));
  assert.equal(comandos(env.chrome, 'Page.removeScriptToEvaluateOnNewDocument')[0][3].identifier, 'script-1');
});

test('aba já solta (cancelada ou fechada): não tenta limpar a página', async () => {
  for (const motivo of ['canceled_by_user', 'target_closed']) {
    const env = ambiente();
    await env.ctl.iniciar(ABA);
    env.chrome.disparar.desanexado(7, motivo);
    await env.relogio.avancar(100);
    assert.equal(comandos(env.chrome, 'Page.removeScriptToEvaluateOnNewDocument').length, 0, motivo);
    assert.equal(env.chrome.chamadas.filter((c) => c[2] === 'Runtime.evaluate' && c[3]?.expression === PARAR_A_PAGINA).length, 0, motivo);
  }
});

test('reanexar registra o script de novo (a sessão nova do CDP não o guarda)', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.desanexado(7, 'replaced_with_devtools');
  await env.relogio.avancar(100);
  assert.equal(comandos(env.chrome, 'Page.addScriptToEvaluateOnNewDocument').length, 2);
  assert.equal(comandos(env.chrome, 'Page.enable').length, 2);
  await env.ctl.parar();
});

test('falha ao instalar a instrumentação desfaz tudo e mostra a mensagem do DevTools', async () => {
  const chrome = chromeFalso();
  const original = chrome.debugger.sendCommand;
  chrome.debugger.sendCommand = async (alvo, metodo, params) => {
    if (metodo === 'Page.addScriptToEvaluateOnNewDocument') throw new Error('x');
    return original(alvo, metodo, params);
  };
  const env = ambiente({ chrome });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.fase, 'erro');
  assert.equal(r.mensagem, MENSAGENS.devtools);
  assert.deepEqual([...chrome.anexados], []);
  assert.equal(env.relogio.ativos, 0);
});

// ---- 5.4: navegação

test('navegação: evento sem query nem fragmento, e t não recua na recarga', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(60_000);
  navegar(env, 'http://127.0.0.1:4300/conta?cpf=123.456.789-09#x');
  await env.relogio.avancar(1_000);
  await env.ctl.parar();
  const eventos = eventosEnviados(env.app);
  const nav = eventos.find((e) => e.type === 'navigation');
  assert.deepEqual(nav, { type: 'navigation', t: 60_000, urlHost: '127.0.0.1', urlPath: '/conta' });
  assert.ok(!JSON.stringify(env.app.recebidas).includes('123.456.789-09'));
  const depois = eventos.filter((e) => e.type === 'sample' && e.t > 60_000);
  assert.ok(depois.length > 0 && depois.every((e) => e.t > 60_000));
});

test('quadro filho (anúncio em iframe) não encerra nem gera navegação', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.evento(7, 'Page.frameNavigated', { frame: { id: 'F2', parentId: 'F1', url: 'https://anuncios.terceiro.com/x' } });
  await env.relogio.avancar(6_000);
  assert.equal((await env.ctl.estado()).fase, 'coletando');
  await env.ctl.parar();
  assert.equal(eventosEnviados(env.app).filter((e) => e.type === 'navigation').length, 0);
});

test('saída do domínio: encerra com left_domain e o endereço novo não é enviado', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(2_000);
  navegar(env, 'https://www.banco-qualquer.com/conta?token=abc123#segredo');
  await env.relogio.avancar(100);
  const stops = env.app.recebidas.filter((m) => m.type === 'session.stop');
  assert.deepEqual(stops.map((m) => m.reason), ['left_domain']);
  const enviado = JSON.stringify(env.app.recebidas);
  for (const proibido of ['banco-qualquer', 'abc123', 'segredo', 'token']) assert.ok(!enviado.includes(proibido), proibido);
  const e = await env.ctl.estado();
  assert.equal(e.fase, 'erro');
  assert.equal(e.mensagem, MENSAGENS.saiu_do_dominio);
  assert.deepEqual([...env.chrome.anexados], []);
});

test('página de erro de rede: vale o endereço que se tentou abrir', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  navegar(env, 'chrome-error://chromewebdata/', { unreachableUrl: 'http://127.0.0.1:4300/cotacoes' });
  await env.relogio.avancar(100);
  assert.equal((await env.ctl.estado()).fase, 'coletando', 'queda de rede não é saída do domínio');
  navegar(env, 'chrome-error://chromewebdata/', { unreachableUrl: 'https://outro-site.com/' });
  await env.relogio.avancar(100);
  assert.equal((await env.ctl.estado()).fase, 'erro');
});

test('redirecionamento ao login gera session_expired uma vez', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA_CORRETORA);
  navegar(env, 'https://www.corretora.com.br/login?voltar=/cotacoes');
  navegar(env, 'https://www.corretora.com.br/login/senha'); // continua no login: sem novo evento
  navegar(env, 'https://www.corretora.com.br/cotacoes');
  navegar(env, 'https://www.corretora.com.br/login'); // saiu e voltou: de novo
  await env.relogio.avancar(100);
  await env.ctl.parar();
  const status = eventosEnviados(env.app).filter((e) => e.type === 'status');
  assert.equal(status.length, 2);
  assert.ok(status.every((e) => e.value === 'session_expired'));
});

test('sem trecho de login configurado, nenhum session_expired', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  navegar(env, 'http://127.0.0.1:4300/login');
  await env.relogio.avancar(100);
  await env.ctl.parar();
  assert.equal(eventosEnviados(env.app).filter((e) => e.type === 'status').length, 0);
});

test('o fragmento conta: rota #/login e navegação dentro do documento', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA_CORRETORA);
  env.chrome.disparar.evento(7, 'Page.navigatedWithinDocument', { frameId: 'F1', url: 'https://www.corretora.com.br/app#/login' });
  env.chrome.disparar.evento(7, 'Page.navigatedWithinDocument', { frameId: 'F9', url: 'https://www.corretora.com.br/outro#/login' }); // outro quadro
  await env.relogio.avancar(100);
  await env.ctl.parar();
  const eventos = eventosEnviados(env.app);
  assert.equal(eventos.filter((e) => e.type === 'status').length, 1);
  assert.equal(eventos.filter((e) => e.type === 'navigation').length, 0, 'dentro do documento não é navegação');
});

test('iniciar já na página de login não gera evento; só a passagem para ela', async () => {
  const env = ambiente();
  await env.ctl.iniciar({ tabId: 7, url: 'https://www.corretora.com.br/login' });
  navegar(env, 'https://www.corretora.com.br/login');
  await env.relogio.avancar(100);
  await env.ctl.parar();
  assert.equal(eventosEnviados(env.app).filter((e) => e.type === 'status').length, 0);
});

// ---- aviso de recarga

test('aviso de recarga: aparece em página já aberta e some depois da recarga', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  assert.deepEqual((await env.ctl.estado()).avisos, [MENSAGENS.recarregar]);
  assert.equal(MENSAGENS.recarregar, 'Recarregue a página (F5) para medir WebSocket e latência.');
  navegar(env, 'http://127.0.0.1:4300/cotacoes');
  assert.deepEqual((await env.ctl.estado()).avisos, []);
  await env.ctl.parar();
});

test('aviso de recarga: não aparece quando o script entrou com a página ainda carregando', async () => {
  const chrome = chromeFalso();
  chrome.readyState = 'loading';
  const env = ambiente({ chrome });
  await env.ctl.iniciar(ABA);
  assert.deepEqual((await env.ctl.estado()).avisos, []);
  await env.ctl.parar();
});

test('aviso de recarga: some quando a primeira amostra já mostra WebSocket medido', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  assert.equal((await env.ctl.estado()).avisos.length, 1);
  await env.relogio.avancar(1_000); // a janela padrão traz mensagens de WebSocket
  assert.deepEqual((await env.ctl.estado()).avisos, []);
  await env.ctl.parar();
});

test('aviso de recarga: nenhum fora da coleta', async () => {
  const env = ambiente();
  assert.deepEqual((await env.ctl.estado()).avisos, []);
});
