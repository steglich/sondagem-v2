import test from 'node:test';
import assert from 'node:assert/strict';
import { formatarEventos, formatarTempo, mapearPopup } from '../lib/popup-estado.js';

const rotulos = (r) => r.botoes.map((b) => b.rotulo);

test('sem pareamento', () => {
  const r = mapearPopup({ fase: 'sem_pareamento' });
  assert.equal(r.texto, 'Digite o código de pareamento nas opções da extensão.');
  assert.deepEqual(rotulos(r), ['Abrir opções']);
});

test('parado', () => {
  const r = mapearPopup({ fase: 'parado' });
  assert.equal(r.texto, 'Abra o site que quer medir e clique em Iniciar.');
  assert.deepEqual(rotulos(r), ['Iniciar monitoramento']);
});

test('conectando: sem botões', () => {
  const r = mapearPopup({ fase: 'conectando' });
  assert.equal(r.texto, 'Conectando ao Sondagem…');
  assert.deepEqual(r.botoes, []);
});

test('coletando mostra tempo mm:ss e eventos com separador de milhar', () => {
  const r = mapearPopup({ fase: 'coletando', tempoMs: 192_400, eventosEnviados: 1940 });
  assert.equal(r.texto, 'Coletando há 03:12 · 1.940 eventos enviados');
  assert.deepEqual(rotulos(r), ['Marcar ação', 'Forçar coleta', 'Parar']);
});

test('ações das etapas futuras ficam desabilitadas quando o recurso está desligado', () => {
  const r = mapearPopup({ fase: 'coletando', tempoMs: 0, eventosEnviados: 0 }, { acao: false, gc: false });
  assert.deepEqual(r.botoes.map((b) => !!b.desabilitado), [true, true, false]);
  assert.equal(r.botoes.find((b) => b.id === 'parar').desabilitado, undefined);
});

test('ação marcada', () => {
  const r = mapearPopup({ fase: 'acao_marcada' });
  assert.equal(r.texto, 'Execute a ação na página e clique em Concluir.');
  assert.deepEqual(rotulos(r), ['Concluir ação', 'Cancelar']);
});

test('erro mostra a mensagem e só oferece tentar de novo', () => {
  const r = mapearPopup({ fase: 'erro', mensagem: 'Não encontrei o Sondagem. Abra o aplicativo e tente de novo.' });
  assert.equal(r.texto, 'Não encontrei o Sondagem. Abra o aplicativo e tente de novo.');
  assert.deepEqual(rotulos(r), ['Tentar de novo']);
});

test('avisos acompanham qualquer estado', () => {
  const avisos = ['Recarregue a página (F5) para medir WebSocket e latência.'];
  assert.deepEqual(mapearPopup({ fase: 'coletando', avisos }).avisos, avisos);
  assert.deepEqual(mapearPopup({ fase: 'parado' }).avisos, []);
});

test('fase desconhecida é erro de programação', () => {
  assert.throws(() => mapearPopup({ fase: 'inventada' }));
});

test('formatação do tempo e dos eventos', () => {
  assert.equal(formatarTempo(0), '00:00');
  assert.equal(formatarTempo(59_999), '00:59');
  assert.equal(formatarTempo(3_725_000), '1:02:05');
  assert.equal(formatarTempo(-5), '00:00');
  assert.equal(formatarEventos(1), '1 evento enviado');
  assert.equal(formatarEventos(0), '0 eventos enviados');
  assert.equal(formatarEventos(1940), '1.940 eventos enviados');
});
