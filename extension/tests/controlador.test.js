import test from 'node:test';
import assert from 'node:assert/strict';
import { criarControlador, MENSAGENS } from '../lib/controlador.js';
import { PADRAO } from '../lib/opcoes.js';
import { pageInstrumentation } from '../../backend/instrumentation/page-script.js';
import { AppFalso, JANELA_PADRAO, RelogioFalso, chromeFalso, esvaziar } from './helpers.js';

const OPCOES = {
  ...PADRAO,
  codigo: 'K7F2-9QXM',
  dominios: [{ dominio: '127.0.0.1', priceSelector: '#preco', wsUrlFilter: '', listSelector: '', rowSelector: '', loginPath: '' }],
};
const ABA = { tabId: 7, url: 'http://127.0.0.1:4300/cotacoes?x=1#y' };

function ambiente({ opcoes = OPCOES, app = new AppFalso(), chrome = chromeFalso() } = {}) {
  const relogio = new RelogioFalso();
  const ctl = criarControlador({
    chrome,
    WebSocketImpl: app.WebSocketImpl,
    agora: relogio.agora,
    timers: relogio.timers,
    lerOpcoes: async () => opcoes,
    versao: '0.2.0',
    pageInstrumentation,
  });
  ctl.registrarListeners();
  return { ctl, app, chrome, relogio };
}

/** Depois de qualquer fim ou falha: nada anexado, nenhum socket aberto, nenhum temporizador ativo. */
function assertLimpo({ app, chrome, relogio }) {
  assert.deepEqual([...chrome.anexados], [], 'depurador ainda anexado');
  assert.deepEqual(app.aberto.map((x) => x.url), [], 'socket ainda aberto');
  assert.equal(relogio.ativos, 0, 'temporizador ainda ativo');
}

const contar = (chrome, nome) => chrome.chamadas.filter((c) => c[0] === nome).length;

test('início: conecta, abre a sessão, anexa o depurador e começa a coletar', async () => {
  const env = ambiente();
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.fase, 'coletando');
  assert.deepEqual(env.app.tipos(), ['hello', 'session.start']);
  const inicio = env.app.recebidas[1];
  assert.equal(inicio.host, '127.0.0.1', 'host sem porta');
  assert.equal(inicio.urlPath, '/cotacoes', 'caminho sem query nem fragmento');
  assert.equal(inicio.config.priceSelector, '#preco');
  assert.equal(inicio.config.wsUrlFilter, null);
  assert.equal(inicio.config.sampleIntervalMs, 1000);
  assert.deepEqual(env.chrome.chamadas.slice(0, 3).map((c) => c.slice(0, 3)), [['attach', 7, '1.3'], ['cmd', 7, 'Performance.enable'], ['cmd', 7, 'Page.enable']]);
  assert.equal(env.relogio.ativos, 2);
  assert.equal(env.app.sockets[0].url, 'ws://127.0.0.1:47823/monitor');
});

test('2 minutos de coleta geram 120 amostras', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(120_000);
  await env.ctl.parar();
  const amostras = env.app.lotes().flatMap((l) => l.events).filter((e) => e.type === 'sample');
  assert.equal(amostras.length, 120);
  assert.deepEqual(amostras.slice(0, 3).map((a) => a.t), [1000, 2000, 3000]);
  assert.equal(amostras[0].heapUsedMB, 50);
  assert.equal(amostras[0].nodes, 1000);
  assert.deepEqual(amostras[0].ws, { messages: 3, opens: 1, closes: 0 });
  const seqs = env.app.lotes().map((l) => l.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  assertLimpo(env);
});

test('lote a cada 5 s', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(5_000);
  assert.deepEqual(env.app.lotes().map((l) => l.events.length), [5]);
  await env.relogio.avancar(5_000);
  assert.equal(env.app.lotes().length, 2);
});

test('o estado mostra tempo decorrido e eventos confirmados', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(12_000);
  const e = await env.ctl.estado();
  assert.equal(e.fase, 'coletando');
  assert.equal(e.tempoMs, 12_000);
  assert.equal(e.eventosEnviados, 10);
});

test('parar: stop com motivo user, depurador solto, socket fechado com 1000', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(3_000);
  const r = await env.ctl.parar();
  assert.equal(r.fase, 'parado');
  assert.deepEqual(env.app.tipos().slice(-2), ['batch', 'session.stop']);
  assert.equal(env.app.recebidas.at(-1).reason, 'user');
  assert.equal(env.app.sockets[0].fechou, 1000);
  assert.equal(contar(env.chrome, 'detach'), 1);
  assertLimpo(env);
});

test('aba fechada: motivo tab_closed, uma só vez', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.tabRemovida(7);
  env.chrome.disparar.desanexado(7, 'target_closed'); // chega junto com o fechamento
  await env.relogio.avancar(100);
  const stops = env.app.recebidas.filter((m) => m.type === 'session.stop');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].reason, 'tab_closed');
  assert.equal((await env.ctl.estado()).fase, 'parado');
  assertLimpo(env);
});

test('aba fechada pelo desanexar primeiro: também tab_closed, uma vez', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.desanexado(7, 'target_closed');
  env.chrome.disparar.tabRemovida(7);
  await env.relogio.avancar(100);
  assert.deepEqual(env.app.recebidas.filter((m) => m.type === 'session.stop').map((m) => m.reason), ['tab_closed']);
  assertLimpo(env);
});

test('cancelar na barra do Chrome: motivo detached e nunca reanexa', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.desanexado(7, 'canceled_by_user');
  await env.relogio.avancar(100);
  assert.deepEqual(env.app.recebidas.filter((m) => m.type === 'session.stop').map((m) => m.reason), ['detached']);
  assert.equal(contar(env.chrome, 'attach'), 1, 'não reanexou');
  assert.equal(contar(env.chrome, 'detach'), 0, 'a aba já estava solta');
  assert.equal((await env.ctl.estado()).fase, 'parado');
  assertLimpo(env);
});

test('outro motivo de desanexar: uma tentativa de reanexar e a coleta continua', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.disparar.desanexado(7, 'replaced_with_devtools');
  await env.relogio.avancar(2_000);
  assert.equal(contar(env.chrome, 'attach'), 2);
  assert.equal((await env.ctl.estado()).fase, 'coletando');
  await env.ctl.parar();
  assertLimpo(env);
});

test('outro motivo de desanexar e o reanexar falha: encerra com detached e avisa', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.falhaAttach = 'Another debugger is already attached';
  env.chrome.disparar.desanexado(7, 'replaced_with_devtools');
  await env.relogio.avancar(100);
  assert.deepEqual(env.app.recebidas.filter((m) => m.type === 'session.stop').map((m) => m.reason), ['detached']);
  const e = await env.ctl.estado();
  assert.equal(e.fase, 'erro');
  assert.equal(e.mensagem, MENSAGENS.depuracao_interrompida);
  assertLimpo(env);
});

// ---- falhas ao iniciar: cada passo desfaz o que já fez

test('aplicativo fechado: mensagem clara e nada sobra', async () => {
  const env = ambiente({ app: Object.assign(new AppFalso(), { recusarConexao: true }) });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.fase, 'erro');
  assert.equal(r.mensagem, 'Não encontrei o Sondagem. Abra o aplicativo e tente de novo.');
  assert.equal(contar(env.chrome, 'attach'), 0);
  assertLimpo(env);
});

test('código inválido: mensagem do spec, sem sessão e sem depurador', async () => {
  const env = ambiente({ app: Object.assign(new AppFalso(), { erroNoHello: 'pairing_invalid' }) });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.mensagem, 'Código de pareamento inválido. Confira o código no aplicativo.');
  assert.ok(!env.app.tipos().includes('session.start'));
  assert.equal(contar(env.chrome, 'attach'), 0);
  assertLimpo(env);
});

test('versão incompatível: mensagem própria', async () => {
  const env = ambiente({ app: Object.assign(new AppFalso(), { versaoAceita: 2 }) });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.mensagem, MENSAGENS.protocol_mismatch);
  assertLimpo(env);
});

test('depurador indisponível: sessão aberta é encerrada com motivo error e a mensagem do DevTools', async () => {
  const env = ambiente({ chrome: chromeFalso({ falhaAttach: 'Another debugger is already attached' }) });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.fase, 'erro');
  assert.equal(r.mensagem, 'Feche o DevTools desta aba para iniciar o monitoramento.');
  const stops = env.app.recebidas.filter((m) => m.type === 'session.stop');
  assert.deepEqual(stops.map((m) => m.reason), ['error']);
  assertLimpo(env);
});

test('falha no Performance.enable depois do attach: solta a aba e encerra a sessão', async () => {
  const env = ambiente({ chrome: chromeFalso({ falhaEnable: 'x' }) });
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.fase, 'erro');
  assert.equal(contar(env.chrome, 'attach'), 1);
  assert.equal(contar(env.chrome, 'detach'), 1);
  assert.deepEqual(env.app.recebidas.filter((m) => m.type === 'session.stop').map((m) => m.reason), ['error']);
  assertLimpo(env);
});

test('página interna do Chrome: recusa sem abrir socket', async () => {
  const env = ambiente();
  for (const url of ['chrome://settings', undefined, 'about:blank']) {
    const r = await env.ctl.iniciar({ tabId: 7, url });
    assert.equal(r.fase, 'erro');
    assert.match(r.mensagem, /não pode ser monitorada/);
  }
  assert.equal(env.app.sockets.length, 0);
  assertLimpo(env);
});

test('domínio fora da lista: pede para incluir nas opções', async () => {
  const env = ambiente();
  const r = await env.ctl.iniciar({ tabId: 7, url: 'https://127.0.0.1.outro.com/' });
  assert.match(r.mensagem, /nas opções/);
  assert.equal(env.app.sockets.length, 0);
});

test('sem código de pareamento: o estado pede o código e iniciar não conecta', async () => {
  const env = ambiente({ opcoes: { ...OPCOES, codigo: '' } });
  assert.equal((await env.ctl.estado()).fase, 'sem_pareamento');
  const r = await env.ctl.iniciar(ABA);
  assert.equal(r.mensagem, 'Digite o código de pareamento nas opções da extensão.');
  assert.equal(env.app.sockets.length, 0);
});

test('clique duplo em Iniciar não abre duas sessões', async () => {
  const env = ambiente();
  const [a, b] = await Promise.all([env.ctl.iniciar(ABA), env.ctl.iniciar(ABA)]);
  assert.ok(['conectando', 'coletando'].includes(a.fase) && ['conectando', 'coletando'].includes(b.fase));
  assert.equal(env.app.sockets.length, 1);
  assert.equal(contar(env.chrome, 'attach'), 1);
  assert.equal(env.app.recebidas.filter((m) => m.type === 'session.start').length, 1);
  await env.ctl.parar();
  assertLimpo(env);
});

test('depois de um erro, "Tentar de novo" funciona', async () => {
  const app = Object.assign(new AppFalso(), { recusarConexao: true });
  const env = ambiente({ app });
  assert.equal((await env.ctl.iniciar(ABA)).fase, 'erro');
  app.recusarConexao = false;
  assert.equal((await env.ctl.iniciar(ABA)).fase, 'coletando');
  await env.ctl.parar();
  assertLimpo(env);
});

// ---- falhas durante a coleta

test('conexão perdida no meio da coleta: solta a aba, para os temporizadores e avisa', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(3_000);
  env.app.sockets[0].close(1006);
  await env.relogio.avancar(100);
  const e = await env.ctl.estado();
  assert.equal(e.fase, 'erro');
  assert.equal(e.mensagem, 'A conexão com o Sondagem foi perdida. A coleta parou.');
  assert.ok(!env.app.tipos().includes('session.stop'), 'sem conexão não há como enviar o stop');
  assertLimpo(env);
});

test('limit_exceeded: a coleta para e o session.stop ainda é enviado', async () => {
  const app = Object.assign(new AppFalso(), { erroNoBatch: 'limit_exceeded' });
  const env = ambiente({ app });
  await env.ctl.iniciar(ABA);
  await env.relogio.avancar(6_000);
  const e = await env.ctl.estado();
  assert.equal(e.fase, 'erro');
  assert.equal(e.mensagem, MENSAGENS.limit_exceeded);
  assert.equal(app.tipos().at(-1), 'session.stop');
  assertLimpo(env);
});

test('session_closed vindo do aplicativo: a coleta para sem enviar stop', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.app.sockets[0]._receber({ type: 'error', code: 'session_closed', message: 'x' });
  await env.relogio.avancar(100);
  const e = await env.ctl.estado();
  assert.equal(e.mensagem, MENSAGENS.session_closed);
  assert.ok(!env.app.tipos().includes('session.stop'));
  assertLimpo(env);
});

test('leitura de métricas que falha omite a amostra e a coleta continua', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  env.chrome.falhaMetricas = true;
  await env.relogio.avancar(3_000);
  env.chrome.falhaMetricas = false;
  await env.relogio.avancar(3_000);
  await env.ctl.parar();
  const amostras = env.app.lotes().flatMap((l) => l.events);
  assert.equal(amostras.length, 3, 'só as 3 amostras depois da falha');
  assert.ok(amostras[0].t >= 4_000);
});

test('uma amostra lenta não acumula leituras simultâneas', async () => {
  const env = ambiente();
  await env.ctl.iniciar(ABA);
  let liberar;
  const trava = new Promise((r) => (liberar = r));
  const original = env.chrome.debugger.sendCommand;
  env.chrome.debugger.sendCommand = async (alvo, metodo) => {
    if (metodo === 'Performance.getMetrics') await trava;
    return original(alvo, metodo);
  };
  await env.relogio.avancar(5_000);
  const emEspera = env.chrome.chamadas.filter((c) => c[2] === 'Performance.getMetrics').length;
  assert.equal(emEspera, 0, 'nenhuma chamada terminou, e as vezes seguintes foram puladas');
  liberar();
  await esvaziar();
  await env.ctl.parar();
});

// ---- mensagens do popup

test('o popup fala com o controlador por mensagens', async () => {
  const env = ambiente();
  assert.equal((await env.chrome.disparar.mensagem({ cmd: 'estado' })).fase, 'parado');
  assert.equal((await env.chrome.disparar.mensagem({ cmd: 'iniciar', ...ABA })).fase, 'coletando');
  assert.equal((await env.chrome.disparar.mensagem({ cmd: 'parar' })).fase, 'parado');
  assert.deepEqual(await env.chrome.disparar.mensagem({ cmd: 'inventado' }), { erro: 'comando_desconhecido' });
  assertLimpo(env);
});
