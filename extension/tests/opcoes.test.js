import test from 'node:test';
import assert from 'node:assert/strict';
import { ALFABETO, PADRAO, codigoValido, normalizarCodigo, validarOpcoes } from '../lib/opcoes.js';

test('o alfabeto tem 31 símbolos e nenhum ambíguo', () => {
  assert.equal(ALFABETO.length, 31);
  assert.ok(![...'01ILO'].some((c) => ALFABETO.includes(c)));
});

test('código: maiúsculas e sem espaços; formato XXXX-XXXX do alfabeto', () => {
  assert.equal(normalizarCodigo('  k7f2-9qxm '), 'K7F2-9QXM');
  assert.equal(codigoValido('K7F2-9QXM'), true);
  for (const ruim of ['K7F2-9QX', 'K7F29QXM', 'K7F2-9QX0', 'K7F2-9QXI', 'k7f2-9qxm', '']) assert.equal(codigoValido(ruim), false, ruim);
});

test('opções padrão são válidas e o código pode ficar vazio', () => {
  const r = validarOpcoes({});
  assert.equal(r.ok, true);
  assert.deepEqual(r.valor, { ...PADRAO, dominios: [] });
});

test('código digitado em minúsculas é salvo normalizado; código ruim é recusado', () => {
  assert.equal(validarOpcoes({ codigo: ' k7f2-9qxm ' }).valor.codigo, 'K7F2-9QXM');
  assert.ok(validarOpcoes({ codigo: 'abc' }).erros.codigo);
});

test('porta e intervalos respeitam os limites do aplicativo', () => {
  assert.equal(validarOpcoes({ porta: '47823' }).valor.porta, 47823);
  for (const p of [80, 1023, 65536, 'x', 1.5, -1]) assert.ok(validarOpcoes({ porta: p }).erros.porta, String(p));
  for (const i of [499, 10001, 1000.5, 'x']) assert.ok(validarOpcoes({ intervaloAmostraMs: i }).erros.intervaloAmostraMs, String(i));
  for (const i of [500, 10000, '2000']) assert.equal(validarOpcoes({ intervaloAmostraMs: i }).ok, true, String(i));
  for (const i of [999, 30001]) assert.ok(validarOpcoes({ intervaloEnvioMs: i }).erros.intervaloEnvioMs, String(i));
});

test('domínio com protocolo é recusado e nada é salvo como válido', () => {
  const r = validarOpcoes({ dominios: [{ dominio: 'https://exemplo.com.br/pagina' }] });
  assert.equal(r.ok, false);
  assert.match(r.erros['dominios.0.dominio'], /só o nome do host/);
});

test('subdomínio e domínio simples são aceitos; duplicados, não', () => {
  const ok = validarOpcoes({ dominios: [{ dominio: 'Exemplo.com.br', priceSelector: '.p' }, { dominio: 'www.exemplo.com.br' }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.valor.dominios[0].dominio, 'exemplo.com.br');
  const dup = validarOpcoes({ dominios: [{ dominio: 'a.com' }, { dominio: 'A.com' }] });
  assert.match(dup.erros['dominios.1.dominio'], /já está na lista/);
});

test('seletores e filtros: até 200 caracteres, contados como caracteres', () => {
  assert.equal(validarOpcoes({ dominios: [{ dominio: 'a.com', priceSelector: '—'.repeat(200) }] }).ok, true);
  const r = validarOpcoes({ dominios: [{ dominio: 'a.com', priceSelector: 'a'.repeat(201), wsUrlFilter: 'a\nb' }] });
  assert.ok(r.erros['dominios.0.priceSelector']);
  assert.ok(r.erros['dominios.0.wsUrlFilter']);
});
