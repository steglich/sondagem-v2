// Comportamento do script de instrumentação da página (fonte: backend/instrumentation/page-script.js).
// O script roda como texto, num contexto isolado; ver pagina-falsa.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarPagina, elemento, plano } from './pagina-falsa.js';

const CFG = { priceSelector: '#preco', wsUrlFilter: '/feed' };

function pronta(cfg = CFG) {
  const p = criarPagina();
  p.instalar(cfg);
  return p;
}

test('instala a API e devolve um snapshot só com números e nulos', () => {
  const p = pronta();
  const s = p.api().snapshot(0);
  assert.deepEqual(Object.keys(s).sort(), ['frames', 'latency', 'longTasks', 'nowMs', 'price', 'watchers', 'ws']);
  assert.equal(s.ws.messages, 0);
  assert.equal(s.latency.p50, null);
  assert.equal(s.longTasks.count, 0);
  const json = JSON.stringify(s);
  assert.ok(!/"[^"]*":"/.test(json), 'nenhum texto no snapshot');
});

test('só o documento principal é instrumentado', () => {
  const p = criarPagina();
  p.janela.top = {}; // dentro de um iframe
  p.instalar(CFG);
  assert.equal(p.api(), undefined);
});

test('instalar duas vezes não instala um segundo proxy de WebSocket', () => {
  const p = pronta();
  p.instalar(CFG);
  const ws = p.novoSocket('wss://x/feed');
  ws.emitir('message');
  assert.equal(p.api().snapshot(0).ws.messages, 1);
});

test('WebSocket: conta mensagens, aberturas e fechamentos só dos sockets que casam com o filtro', () => {
  const p = pronta();
  const feed = p.novoSocket('wss://corretora/feed');
  const chat = p.novoSocket('wss://corretora/chat');
  feed.emitir('open');
  p.avancar(10);
  feed.emitir('message');
  feed.emitir('message');
  chat.emitir('message');
  feed.close();
  const ws = p.api().snapshot(0).ws;
  assert.equal(ws.messages, 2);
  assert.equal(ws.opens, 1);
  assert.equal(ws.closes, 1);
  assert.equal(ws.firstMessageMs, 10);
});

test('sem filtro, todos os sockets contam', () => {
  const p = pronta({ priceSelector: '#preco' });
  p.novoSocket('wss://a/x').emitir('message');
  p.novoSocket('wss://b/y').emitir('message');
  assert.equal(p.api().snapshot(0).ws.messages, 2);
});

test('preço e latência: mensagem seguida de mudança no elemento', () => {
  const p = pronta();
  const preco = elemento('#preco', '31,42');
  p.elementos['#preco'] = preco;
  const ws = p.novoSocket('wss://x/feed');
  p.avancar(100);
  ws.emitir('message');
  p.avancar(30);
  p.mutacao({ target: preco, addedNodes: [] });
  const s = p.api().snapshot(0);
  assert.equal(s.price.updates, 1);
  assert.equal(s.latency.count, 1);
  assert.equal(s.latency.p50, 30);
  assert.equal(s.latency.max, 30);
  // A mesma mensagem não gera uma segunda latência.
  p.avancar(5);
  p.mutacao({ target: preco, addedNodes: [] });
  const s2 = p.api().snapshot(0);
  assert.equal(s2.price.updates, 2);
  assert.equal(s2.latency.count, 1);
});

test('latência acima de 2 s entre a mensagem e a mudança é ignorada', () => {
  const p = pronta();
  const preco = elemento('#preco', '31,42');
  p.elementos['#preco'] = preco;
  p.novoSocket('wss://x/feed').emitir('message');
  p.avancar(2500);
  p.mutacao({ target: preco, addedNodes: [] });
  assert.equal(p.api().snapshot(0).latency.count, 0);
});

test('mudança sem texto no preço não conta', () => {
  const p = pronta();
  const preco = elemento('#preco', '   ');
  p.elementos['#preco'] = preco;
  p.mutacao({ target: preco, addedNodes: [] });
  assert.equal(p.api().snapshot(0).price.updates, 0);
});

test('tarefas longas: contagem, total e maior', () => {
  const p = pronta();
  p.tarefaLonga(100, 80);
  p.tarefaLonga(500, 120);
  const t = plano(p.api().snapshot(0).longTasks);
  assert.deepEqual(t, { count: 2, totalMs: 200, maxMs: 120 });
});

test('snapshot(since) só traz o que veio depois', () => {
  const p = pronta();
  const ws = p.novoSocket('wss://x/feed');
  p.avancar(100);
  ws.emitir('message');
  p.avancar(900);
  ws.emitir('message');
  p.tarefaLonga(50, 60);
  p.tarefaLonga(1000, 70);
  const s = p.api().snapshot(500);
  assert.equal(s.ws.messages, 1);
  assert.equal(s.longTasks.count, 1);
  assert.equal(s.longTasks.maxMs, 70);
});

test('quadros: total, perdidos (> 33 ms) e maior intervalo', () => {
  const p = pronta();
  p.api().startFrames();
  p.quadro(16); // primeiro quadro: só marca
  p.quadro(16);
  p.quadro(50);
  const f = plano(p.api().snapshot(0).frames);
  assert.deepEqual(f, { total: 2, dropped: 1, maxGapMs: 50 });
});

test('suspend e resume: a pausa não conta como quadro perdido nem como tarefa longa', () => {
  const p = pronta();
  p.api().startFrames();
  p.quadro(16);
  p.api().suspend();
  p.quadro(400);
  p.tarefaLonga(p.agora - 300, 250);
  p.api().resume();
  p.quadro(16);
  p.quadro(16);
  const s = p.api().snapshot(0);
  assert.equal(s.frames.dropped, 0);
  assert.equal(s.longTasks.count, 0);
});

test('vigia de lista: atualizações e linhas', () => {
  const p = pronta();
  const lista = elemento('#lista');
  p.elementos['#lista'] = lista;
  p.api().watch('list', '#lista', 'tr');
  p.mutacao({ target: lista, addedNodes: [] });
  p.mutacao({ target: lista, addedNodes: [] });
  const w = p.api().snapshot(0).watchers.list;
  assert.equal(w.updates, 2);
  assert.equal(w.rows, 0); // `querySelectorAll` falso devolve lista vazia
});

test('ação marcada: o tempo começa no primeiro gesto e termina dois quadros depois da mudança', async () => {
  const p = pronta();
  const area = elemento('#area');
  p.elementos['#area'] = area;
  p.api().arm({ selector: '#area' });
  p.avancar(5000); // tempo entre marcar e clicar não conta
  p.disparar('pointerdown');
  p.avancar(300);
  p.mutacao({ target: area, addedNodes: [] });
  p.quadro(16);
  p.quadro(16);
  const r = await p.api().result(1000);
  assert.ok(r.durationMs >= 300 && r.durationMs < 400, `durationMs=${r.durationMs}`);
});

test('ação sem resposta no prazo devolve null', async () => {
  const p = pronta();
  p.api().arm({ selector: '#area', startNow: true });
  const promessa = p.api().result(1000);
  p.avancar(1100);
  assert.equal(await promessa, null);
});

test('closeSockets fecha os sockets acompanhados', () => {
  const p = pronta();
  const a = p.novoSocket('wss://x/feed');
  p.novoSocket('wss://x/chat');
  assert.equal(p.api().closeSockets(), 1);
  assert.equal(a.fechado, true);
});

// ---- mudanças do design D3

const vis = (p, oculta) => {
  p.janela.document.hidden = oculta;
  p.disparar('doc:visibilitychange');
};

test('mais de 20.000 mensagens: a leitura da janela conta todas, e o primeiro horário não se perde', () => {
  const p = pronta();
  const ws = p.novoSocket('wss://x/feed');
  p.avancar(7);
  ws.emitir('message');
  for (let i = 0; i < 24_999; i++) ws.emitir('message');
  const w = plano(p.api().takeWindow());
  assert.equal(w.ws.messages, 25_000);
  assert.equal(w.ws.firstMessageMs, 7);
  // A lista acumulada fica limitada (metade mais antiga descartada), mas o primeiro horário continua.
  const s = plano(p.api().snapshot(0));
  assert.ok(s.ws.messages <= 20_000 && s.ws.messages > 10_000, `acumulado: ${s.ws.messages}`);
  assert.equal(s.ws.firstMessageMs, 7);
  // A leitura seguinte ainda conta as mensagens do seu intervalo.
  for (let i = 0; i < 30; i++) ws.emitir('message');
  assert.equal(p.api().takeWindow().ws.messages, 30);
});

test('takeWindow traz só o intervalo desde a última leitura e zera os contadores', () => {
  const p = pronta();
  const ws = p.novoSocket('wss://x/feed');
  ws.emitir('open');
  ws.emitir('message');
  ws.emitir('message');
  p.tarefaLonga(10, 70);
  const a = plano(p.api().takeWindow());
  assert.deepEqual([a.ws.messages, a.ws.opens, a.longTasks.count], [2, 1, 1]);
  ws.emitir('message');
  ws.close();
  const b = plano(p.api().takeWindow());
  assert.deepEqual([b.ws.messages, b.ws.opens, b.ws.closes, b.longTasks.count], [1, 0, 1, 0]);
  const c = plano(p.api().takeWindow());
  assert.deepEqual([c.ws.messages, c.ws.closes], [0, 0]);
});

test('takeWindow tem o formato do snapshot e só números e nulos', () => {
  const p = pronta();
  const w = plano(p.api().takeWindow());
  assert.deepEqual(Object.keys(w).sort(), Object.keys(plano(p.api().snapshot(0))).sort());
  assert.ok(!/"[^"]*":"/.test(JSON.stringify(w)));
});

test('travamento isolado de 400 ms aparece em exatamente uma janela', () => {
  const p = pronta();
  const janelas = [];
  for (let seg = 1; seg <= 20; seg++) {
    p.avancar(1000);
    if (seg === 11) p.tarefaLonga(10_000, 400); // travou no segundo 10; a entrada chega depois
    janelas.push(plano(p.api().takeWindow()).longTasks);
  }
  const com = janelas.filter((l) => l.maxMs === 400);
  assert.equal(com.length, 1);
  assert.equal(janelas.reduce((n, l) => n + l.count, 0), 1);
});

test('tarefa longa entregue depois da leitura entra na próxima janela, uma única vez', () => {
  const p = pronta();
  p.avancar(1000);
  p.api().takeWindow(); // leitura no meio de uma tarefa que ainda não foi entregue
  p.tarefaLonga(900, 150);
  assert.equal(p.api().takeWindow().longTasks.count, 1);
  assert.equal(p.api().takeWindow().longTasks.count, 0);
});

test('tarefas longas anteriores ao início da coleta não contam', () => {
  const p = criarPagina();
  p.avancar(5000); // a página já estava aberta
  p.instalar(CFG);
  p.tarefaLonga(100, 90); // veio do buffer do navegador, antes do início
  p.tarefaLonga(5100, 60);
  assert.equal(p.api().takeWindow().longTasks.count, 1);
});

test('aba oculta: a ausência não vira quadro perdido', () => {
  const p = pronta();
  p.api().startFrames();
  p.quadro(16);
  p.quadro(16);
  vis(p, true);
  p.avancar(30_000); // sem requestAnimationFrame enquanto oculta
  vis(p, false);
  p.quadro(16);
  p.quadro(16);
  const f = plano(p.api().takeWindow().frames);
  assert.equal(f.dropped, 0);
  assert.ok(f.maxGapMs < 33, `maxGapMs=${f.maxGapMs}`);
});

test('zerar a janela de quadros não zera o último quadro', () => {
  const p = pronta();
  p.api().startFrames();
  p.quadro(16);
  p.quadro(16);
  assert.equal(p.api().takeWindow().frames.total, 1);
  p.quadro(16); // o intervalo até o quadro anterior ainda é medido
  assert.equal(p.api().takeWindow().frames.total, 1);
});

test('startFrames repetido não cria um segundo laço', () => {
  const p = pronta();
  p.api().startFrames();
  p.api().startFrames();
  assert.equal(p.quadrosPendentes(), 1);
  p.api().stopFrames();
  p.api().startFrames(); // antes do próximo quadro: o laço anterior ainda está agendado
  assert.equal(p.quadrosPendentes(), 1);
  p.quadro(16);
  p.quadro(16);
  assert.equal(p.quadrosPendentes(), 1);
  assert.equal(plano(p.api().snapshot(0).frames).total, 1);
});

test('reinício no mesmo documento com outra configuração', () => {
  const p = pronta();
  const feed = p.novoSocket('wss://x/feed');
  const chat = p.novoSocket('wss://x/chat'); // já existia antes do reinício
  feed.emitir('message');
  chat.emitir('message');
  assert.equal(p.api().snapshot(0).ws.messages, 1);
  p.instalar({ priceSelector: '#outro', wsUrlFilter: '/chat' }); // segunda injeção = start(cfg)
  assert.equal(p.api().takeWindow().ws.messages, 0, 'o reinício zera o que veio antes');
  feed.emitir('message');
  chat.emitir('message');
  chat.emitir('message');
  assert.equal(p.api().takeWindow().ws.messages, 2, 'agora o filtro é /chat, também para sockets antigos');
  // Nunca um segundo proxy: uma mensagem conta uma vez.
  chat.emitir('message');
  assert.equal(p.api().takeWindow().ws.messages, 1);
});

test('stop desconecta os observadores, esvazia as listas e deixa o proxy inerte', () => {
  const p = pronta();
  const ws = p.novoSocket('wss://x/feed');
  ws.emitir('message');
  p.api().startFrames();
  p.api().stop();
  assert.ok(p.observadoresMutacao.every((o) => !o.ativo));
  assert.ok(p.observadoresPerformance.every((o) => !o.ativo));
  ws.emitir('message');
  p.tarefaLonga(1, 100);
  const w = plano(p.api().takeWindow());
  assert.deepEqual([w.ws.messages, w.longTasks.count], [0, 0]);
  assert.equal(plano(p.api().snapshot(0)).ws.messages, 0);
  assert.ok(p.api(), 'a API continua instalada');
  // Uma nova injeção reinicia sem duplicar o proxy.
  p.instalar(CFG);
  ws.emitir('message');
  assert.equal(p.api().takeWindow().ws.messages, 1);
});

test('cfg da extensão: iniciarQuadros liga o laço e listSelector cria o vigia da lista', () => {
  const p = criarPagina();
  p.instalar({ ...CFG, iniciarQuadros: true, listSelector: '#lista', rowSelector: 'tr' });
  assert.equal(p.quadrosPendentes(), 1);
  const lista = elemento('#lista');
  p.elementos['#lista'] = lista;
  p.mutacao({ target: lista, addedNodes: [] });
  assert.equal(plano(p.api().takeWindow()).watchers.list.updates, 1);
});

test('latência por janela', () => {
  const p = pronta();
  const preco = elemento('#preco', '1');
  p.elementos['#preco'] = preco;
  const ws = p.novoSocket('wss://x/feed');
  for (const atraso of [10, 20, 30]) {
    ws.emitir('message');
    p.avancar(atraso);
    p.mutacao({ target: preco, addedNodes: [] });
  }
  const a = plano(p.api().takeWindow());
  assert.deepEqual([a.latency.count, a.latency.max], [3, 30]);
  assert.equal(p.api().takeWindow().latency.count, 0);
});

test('tarefa longa durante a pausa de coleta de lixo não conta na janela', () => {
  const p = pronta();
  p.api().suspend();
  p.avancar(300);
  p.tarefaLonga(p.agora - 280, 250); // chega ainda suspenso
  p.api().resume();
  p.avancar(500);
  p.tarefaLonga(p.agora - 100, 80); // depois, tarefa de verdade
  assert.equal(plano(p.api().takeWindow().longTasks).count, 1);
});

test('actionState: none, waiting, started e done', async () => {
  const p = pronta();
  const area = elemento('#area');
  p.elementos['#area'] = area;
  assert.equal(p.api().actionState(), 'none');
  p.api().arm({ selector: '#area' });
  assert.equal(p.api().actionState(), 'waiting');
  p.disparar('pointerdown');
  assert.equal(p.api().actionState(), 'started');
  p.avancar(200);
  p.mutacao({ target: area, addedNodes: [] });
  p.quadro(16);
  p.quadro(16);
  assert.equal(p.api().actionState(), 'done');
  await p.api().result(1000);
  assert.equal(p.api().actionState(), 'none');
  // Reiniciar a instrumentação (página trocada) descarta a ação marcada.
  p.api().arm({ selector: '#area' });
  p.instalar(CFG);
  assert.equal(p.api().actionState(), 'none');
});
