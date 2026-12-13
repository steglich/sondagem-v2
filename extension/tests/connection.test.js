import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Conexao, ErroSondagem, montarBatch, montarHello, montarSessionStart, montarStop } from '../lib/connection.js';
import { AppFalso, RelogioFalso, esvaziar } from './helpers.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'protocol');
const ler = (nome) => JSON.parse(readFileSync(join(fixtures, `${nome}.json`), 'utf8'));
const valida = (arquivo, nome) => ler(arquivo).valid.find((c) => c.name === nome).message;

function nova({ app = new AppFalso(), relogio = new RelogioFalso(), ...extra } = {}) {
  const eventos = { fechou: [], erros: [] };
  const conexao = new Conexao({
    WebSocketImpl: app.WebSocketImpl,
    url: 'ws://127.0.0.1:47823/monitor',
    codigo: 'K7F2-9QXM',
    versao: '0.2.0',
    timers: relogio.timers,
    onFechou: (i) => eventos.fechou.push(i),
    onErroServidor: (i) => eventos.erros.push(i),
    ...extra,
  });
  return { app, relogio, conexao, eventos };
}

const dadosSessao = {
  host: 'www.exemplo-broker.com.br',
  urlPath: '/cotacoes',
  label: 'Home broker — tarde',
  priceSelector: '.cotacao-atual',
  wsUrlFilter: 'wss://stream.exemplo-broker.com.br',
  sampleIntervalMs: 1000,
};

const amostra = (t) => ({ type: 'sample', t });

async function sessaoAberta(opcoes) {
  const c = nova(opcoes);
  await c.conexao.abrir();
  await c.conexao.iniciarSessao(dadosSessao);
  return c;
}

// ---- mensagens conferem com as fixtures

test('hello gerado confere com a fixture', () => {
  assert.deepEqual(montarHello({ codigo: 'K7F2-9QXM', versao: '0.2.0' }), valida('hello', 'simples'));
  const retomada = valida('hello', 'com retomada');
  assert.deepEqual(montarHello({ codigo: 'K7F2-9QXM', versao: '0.2.0', retomar: retomada.resume }), retomada);
});

test('session.start gerado confere com a fixture', () => {
  assert.deepEqual(montarSessionStart(dadosSessao), valida('session.start', 'completo'));
});

test('seletor vazio vira "" e filtro vazio vira null', () => {
  const m = montarSessionStart({ ...dadosSessao, priceSelector: '', wsUrlFilter: '' });
  assert.equal(m.config.priceSelector, '');
  assert.equal(m.config.wsUrlFilter, null);
  assert.deepEqual(montarSessionStart({ ...dadosSessao, wsUrlFilter: undefined }).config.wsUrlFilter, null);
});

test('batch e stop gerados conferem com as fixtures', () => {
  assert.deepEqual(montarBatch(12, [valida('batch', 'amostra completa').events[0]]), valida('batch', 'amostra completa'));
  for (const c of ler('session.stop').valid) assert.deepEqual(montarStop(c.message.reason), c.message);
});

test('o cliente entende cada mensagem do servidor das fixtures', async () => {
  for (const { name, message } of ler('servidor').messages) {
    if (message.type !== 'welcome') continue;
    const c = nova();
    c.app.erroNoHello = null;
    await c.conexao.abrir();
    assert.equal(c.conexao.resumeToken, 'b7c9', name);
  }
  // `ack` com e sem `duplicate` fecham o lote em voo.
  for (const duplicado of [false, true]) {
    const c = await sessaoAberta({ app: Object.assign(new AppFalso(), { responderAck: false }) });
    c.conexao.adicionar(amostra(1));
    c.conexao.fecharLote();
    c.app.sockets[0]._receber(duplicado ? { type: 'ack', seq: 1, duplicate: true } : { type: 'ack', seq: 1 });
    assert.equal(c.conexao.emVoo, null);
  }
});

// ---- fluxo

test('fluxo: hello, session.start, lote com ack e session.stop', async () => {
  const { app, conexao } = await sessaoAberta();
  assert.equal(conexao.sessionId, app.sessaoId);
  conexao.adicionar(amostra(1000));
  conexao.adicionar(amostra(2000));
  conexao.fecharLote();
  await esvaziar();
  assert.deepEqual(app.lotes().map((l) => [l.seq, l.events.length]), [[1, 2]]);
  assert.equal(conexao.eventosConfirmados, 2);
  const r = await conexao.parar('user');
  assert.equal(r.relatorioPronto, true);
  assert.deepEqual(app.tipos(), ['hello', 'session.start', 'batch', 'session.stop']);
  assert.equal(app.sockets[0].fechou, 1000);
});

test('o seq é atribuído ao fechar o lote e só um lote fica em trânsito', async () => {
  const app = Object.assign(new AppFalso(), { responderAck: false });
  const { conexao } = await sessaoAberta({ app });
  for (let i = 0; i < 3; i++) {
    conexao.adicionar(amostra(i));
    conexao.fecharLote();
  }
  await esvaziar();
  assert.deepEqual(app.lotes().map((l) => l.seq), [1], 'só o primeiro foi enviado');
  app.sockets[0]._receber({ type: 'ack', seq: 1 });
  await esvaziar();
  assert.deepEqual(app.lotes().map((l) => l.seq), [1, 2]);
  app.sockets[0]._receber({ type: 'ack', seq: 2 });
  await esvaziar();
  assert.deepEqual(app.lotes().map((l) => l.seq), [1, 2, 3]);
});

test('60 eventos fecham o lote sozinhos', async () => {
  const { app, conexao } = await sessaoAberta();
  for (let i = 0; i < 125; i++) conexao.adicionar(amostra(i));
  await esvaziar();
  assert.deepEqual(app.lotes().map((l) => l.events.length), [60, 60]);
  assert.equal(conexao.buffer.length, 5);
});

test('lote vazio não é enviado', async () => {
  const { app, conexao } = await sessaoAberta();
  conexao.fecharLote();
  await esvaziar();
  assert.equal(app.lotes().length, 0);
});

test('sem ack em 10 s o mesmo lote é reenviado, com o mesmo seq', async () => {
  const app = Object.assign(new AppFalso(), { responderAck: false });
  const { relogio, conexao } = await sessaoAberta({ app });
  conexao.adicionar(amostra(1));
  conexao.fecharLote();
  await relogio.avancar(9_000);
  assert.equal(app.lotes().length, 1);
  await relogio.avancar(1_500);
  assert.equal(app.lotes().length, 2);
  assert.deepEqual(app.lotes()[1], app.lotes()[0]);
  await relogio.avancar(10_000);
  assert.equal(app.lotes().length, 3);
  app.sockets[0]._receber({ type: 'ack', seq: 1, duplicate: true });
  await relogio.avancar(30_000);
  assert.equal(app.lotes().length, 3, 'depois do ack não reenvia mais');
});

test('parar envia o lote aberto antes do session.stop', async () => {
  const { app, conexao } = await sessaoAberta();
  conexao.adicionar(amostra(1));
  await conexao.parar('user');
  assert.deepEqual(app.tipos().slice(-2), ['batch', 'session.stop']);
  assert.equal(conexao.eventosConfirmados, 1);
});

test('parar espera o ack pendente antes do session.stop', async () => {
  const app = Object.assign(new AppFalso(), { responderAck: false });
  const { relogio, conexao } = await sessaoAberta({ app });
  conexao.adicionar(amostra(1));
  conexao.fecharLote();
  const parada = conexao.parar('user');
  await esvaziar();
  assert.ok(!app.tipos().includes('session.stop'), 'ainda espera o ack');
  app.sockets[0]._receber({ type: 'ack', seq: 1 });
  await esvaziar();
  assert.equal(app.tipos().at(-1), 'session.stop');
  await parada;
  void relogio;
});

test('sem resposta do aplicativo, parar ainda fecha o socket', async () => {
  const app = Object.assign(new AppFalso(), { responderAck: false, responderStop: false });
  const { relogio, conexao } = await sessaoAberta({ app });
  conexao.adicionar(amostra(1));
  const parada = conexao.parar('user', { prazoMs: 2000 });
  await relogio.avancar(2100); // prazo do ack
  await relogio.avancar(2100); // prazo do report.ready
  const r = await parada;
  assert.equal(r.relatorioPronto, false);
  assert.equal(app.sockets[0].fechou, 1000);
});

// ---- erros

test('aplicativo fechado: app_indisponivel', async () => {
  const app = Object.assign(new AppFalso(), { recusarConexao: true });
  const { conexao } = nova({ app });
  await assert.rejects(conexao.abrir(), (e) => e instanceof ErroSondagem && e.codigo === 'app_indisponivel');
});

test('sem resposta ao abrir: app_indisponivel depois de 5 s', async () => {
  const relogio = new RelogioFalso();
  const WebSocketImpl = class { constructor() { this.readyState = 0; } close() {} send() {} };
  const conexao = new Conexao({ WebSocketImpl, url: 'ws://x', codigo: 'A', versao: '1', timers: relogio.timers });
  const p = conexao.abrir();
  p.catch(() => {});
  await relogio.avancar(5_100);
  await assert.rejects(p, (e) => e.codigo === 'app_indisponivel');
});

test('código inválido: pairing_invalid', async () => {
  const app = Object.assign(new AppFalso(), { erroNoHello: 'pairing_invalid' });
  const { conexao } = nova({ app });
  await assert.rejects(conexao.abrir(), (e) => e.codigo === 'pairing_invalid');
});

test('versão diferente: protocol_mismatch', async () => {
  const app = Object.assign(new AppFalso(), { versaoAceita: 2 });
  const { conexao } = nova({ app });
  await assert.rejects(conexao.abrir(), (e) => e.codigo === 'protocol_mismatch');
});

test('invalid_message num lote: encerra sem reenviar', async () => {
  const app = Object.assign(new AppFalso(), { erroNoBatch: 'invalid_message' });
  const { relogio, conexao, eventos } = await sessaoAberta({ app });
  conexao.adicionar(amostra(1));
  conexao.fecharLote();
  await relogio.avancar(60_000);
  assert.equal(app.lotes().length, 1, 'nenhum reenvio');
  assert.deepEqual(eventos.erros, [{ codigo: 'invalid_message' }]);
  assert.equal(conexao.morta, true);
});

test('limit_exceeded: avisa, mantém a conexão e ainda envia o session.stop', async () => {
  const app = Object.assign(new AppFalso(), { erroNoBatch: 'limit_exceeded' });
  const { relogio, conexao, eventos } = await sessaoAberta({ app });
  conexao.adicionar(amostra(1));
  conexao.fecharLote();
  await relogio.avancar(30_000);
  assert.equal(app.lotes().length, 1, 'o lote recusado não é reenviado');
  assert.deepEqual(eventos.erros, [{ codigo: 'limit_exceeded' }]);
  assert.equal(conexao.morta, false);
  const r = await conexao.parar('error');
  assert.equal(r.relatorioPronto, true);
  assert.equal(app.tipos().at(-1), 'session.stop');
});

test('session_closed durante a sessão: avisa o dono da conexão', async () => {
  const { app, conexao, eventos } = await sessaoAberta();
  app.sockets[0]._receber({ type: 'error', code: 'session_closed', message: 'x' });
  assert.deepEqual(eventos.erros, [{ codigo: 'session_closed' }]);
  void conexao;
});

test('queda da conexão no meio da coleta avisa onFechou uma vez', async () => {
  const { app, conexao, eventos } = await sessaoAberta();
  app.sockets[0].close(1006);
  await esvaziar();
  assert.deepEqual(eventos.fechou, [{ codigo: 1006 }]);
  assert.equal(conexao.morta, true);
});

test('fechar de propósito não avisa onFechou', async () => {
  const { conexao, eventos } = await sessaoAberta();
  conexao.fechar(1000);
  await esvaziar();
  assert.deepEqual(eventos.fechou, []);
});

test('depois de morta, a conexão ignora eventos novos e não agenda nada', async () => {
  const { relogio, conexao } = await sessaoAberta();
  conexao.fechar();
  conexao.adicionar(amostra(1));
  conexao.fecharLote();
  assert.equal(conexao.buffer.length, 0);
  assert.equal(relogio.ativos, 0);
});
