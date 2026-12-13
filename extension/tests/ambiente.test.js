import test from 'node:test';
import assert from 'node:assert/strict';
import { timersDoNavegador } from '../lib/ambiente.js';

/** Um "global" que age como o do navegador: as funções exigem ser chamadas a partir dele. */
function globalEstrito() {
  const g = { chamadas: [] };
  for (const nome of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']) {
    g[nome] = function (...args) {
      if (this !== g) throw new TypeError(`Illegal invocation: ${nome}`);
      g.chamadas.push(nome);
      return 1;
    };
  }
  return g;
}

test('chamar a função solta de um objeto comum falha como no navegador (o defeito que isto evita)', () => {
  const g = globalEstrito();
  const ingenuo = { setTimeout: g.setTimeout };
  assert.throws(() => ingenuo.setTimeout(() => {}, 1), /Illegal invocation/);
});

test('timersDoNavegador chama cada função a partir do global', () => {
  const g = globalEstrito();
  const t = timersDoNavegador(g);
  t.setTimeout(() => {}, 10);
  t.clearTimeout(1);
  t.setInterval(() => {}, 10);
  t.clearInterval(1);
  assert.deepEqual(g.chamadas, ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']);
});

test('sem argumento usa o global de verdade', () => {
  const t = timersDoNavegador();
  const id = t.setTimeout(() => {}, 1_000_000);
  t.clearTimeout(id);
});
