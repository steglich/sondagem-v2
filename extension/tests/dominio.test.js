import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarUrl, casaDominio, escolherConfig, hostValido, normalizarDominio } from '../lib/dominio.js';

const lista = [{ dominio: 'exemplo.com.br', priceSelector: '.p' }, { dominio: 'api.exemplo.com.br', priceSelector: '.q' }];

test('domínio informado com protocolo ou caminho é recusado', () => {
  for (const ruim of ['https://exemplo.com.br/pagina', 'http://exemplo.com.br', 'exemplo.com.br/x', 'exemplo.com.br:8080', '*.exemplo.com.br', 'a b.com', '', '  ', '.exemplo.com', 'exemplo..com']) {
    assert.equal(normalizarDominio(ruim).ok, false, ruim);
  }
  assert.match(normalizarDominio('https://x.com').erro, /só o nome do host/);
});

test('domínio válido é normalizado em minúsculas, sem espaços', () => {
  assert.deepEqual(normalizarDominio('  Exemplo.COM.br '), { ok: true, valor: 'exemplo.com.br' });
  assert.equal(normalizarDominio('127.0.0.1').ok, true);
  assert.equal(normalizarDominio('localhost').ok, true);
});

test('subdomínio casa; domínio parecido não casa', () => {
  assert.equal(casaDominio('exemplo.com.br', 'exemplo.com.br'), true);
  assert.equal(casaDominio('www.exemplo.com.br', 'exemplo.com.br'), true);
  assert.equal(casaDominio('a.b.exemplo.com.br', 'exemplo.com.br'), true);
  assert.equal(casaDominio('exemplo.com.br.outro.com', 'exemplo.com.br'), false);
  assert.equal(casaDominio('xexemplo.com.br', 'exemplo.com.br'), false);
  assert.equal(casaDominio('com.br', 'exemplo.com.br'), false);
  assert.equal(casaDominio('WWW.Exemplo.com.br', 'exemplo.com.br'), true);
});

test('entre dois domínios que casam vale o mais específico', () => {
  assert.equal(escolherConfig('api.exemplo.com.br', lista).priceSelector, '.q');
  assert.equal(escolherConfig('www.exemplo.com.br', lista).priceSelector, '.p');
  assert.equal(escolherConfig('outro.com', lista), null);
});

test('host usa hostname: a porta nunca vai ao aplicativo', () => {
  const r = avaliarUrl('http://127.0.0.1:4300/cotacoes?x=1#y', [{ dominio: '127.0.0.1' }]);
  assert.equal(r.ok, true);
  assert.equal(r.host, '127.0.0.1');
  assert.equal(r.urlPath, '/cotacoes');
});

test('caminho sem query nem fragmento e cortado em 200 caracteres', () => {
  const r = avaliarUrl(`https://exemplo.com.br/conta?cpf=123#x`, lista);
  assert.equal(r.urlPath, '/conta');
  const longo = avaliarUrl(`https://exemplo.com.br/${'a'.repeat(300)}`, lista);
  assert.equal(longo.urlPath.length, 200);
});

test('páginas internas, sem endereço ou de outro protocolo não podem ser monitoradas', () => {
  for (const url of ['chrome://settings', undefined, 'about:blank', 'file:///etc/passwd', 'ftp://exemplo.com.br/', 'chrome-extension://x/a.html', '']) {
    const r = avaliarUrl(url, lista);
    assert.equal(r.ok, false, String(url));
    assert.equal(r.motivo, 'nao_monitoravel');
    assert.match(r.mensagem, /não pode ser monitorada/);
  }
});

test('domínio fora da lista pede para incluir nas opções', () => {
  const r = avaliarUrl('https://exemplo.com.br.outro.com/', lista);
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'dominio_fora_da_lista');
  assert.match(r.mensagem, /nas opções/);
});

test('hostValido espelha a regra do servidor', () => {
  assert.equal(hostValido('a.com'), true);
  assert.equal(hostValido('-a.com'), false);
  assert.equal(hostValido('a-.com'), false);
  assert.equal(hostValido('a'.repeat(64) + '.com'), false);
  assert.equal(hostValido(('a'.repeat(60) + '.').repeat(5) + 'com'), false);
  assert.equal(hostValido('[::1]'), false);
});
