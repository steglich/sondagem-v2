import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRunRequest } from '../lib/validation.js';

const REPEATS_ERROR = 'Repetições do carregamento deve ser um número inteiro de 1 a 10.';

function expectError(body, message) {
  assert.deepEqual(validateRunRequest(body), { ok: false, error: message });
}

test('corpo que não é objeto é recusado', () => {
  for (const body of [null, 'texto', 42, [1, 2]]) {
    expectError(body, 'O corpo deve ser um objeto JSON.');
  }
});

test('URL ausente é recusada', () => {
  expectError({ scenarios: ['load'] }, 'Informe a URL.');
  expectError({ url: '   ', scenarios: ['load'] }, 'Informe a URL.');
});

test('URL inválida é recusada', () => {
  expectError({ url: 'não é url', scenarios: ['load'] }, 'URL inválida.');
});

test('protocolo ftp:// é recusado', () => {
  expectError({ url: 'ftp://example.com', scenarios: ['load'] }, 'A URL deve começar com http:// ou https://.');
});

test('protocolo file:// é recusado', () => {
  expectError({ url: 'file:///etc/passwd', scenarios: ['load'] }, 'A URL deve começar com http:// ou https://.');
});

test('scenarios vazio ou ausente é recusado', () => {
  expectError({ url: 'https://example.com', scenarios: [] }, 'Escolha pelo menos um teste.');
  expectError({ url: 'https://example.com' }, 'Escolha pelo menos um teste.');
});

test('teste desconhecido é recusado e citado na mensagem', () => {
  const r = validateRunRequest({ url: 'https://example.com', scenarios: ['inexistente'] });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'Teste desconhecido: inexistente.');
  assert.ok(r.error.includes('inexistente'));
});

test('loadRepeats fora da faixa, fracionário ou texto é recusado', () => {
  for (const loadRepeats of [0, 11, 2.5, '3']) {
    expectError({ url: 'https://example.com', scenarios: ['load'], loadRepeats }, REPEATS_ERROR);
  }
});

test('pedido válido aplica padrões', () => {
  const r = validateRunRequest({ url: 'https://example.com', scenarios: ['load', 'load'] });
  assert.deepEqual(r, {
    ok: true,
    value: {
      url: 'https://example.com/',
      requireLogin: false,
      scenarios: ['load'],
      config: { loadRepeats: 3, loginUrlPattern: null, blockWrites: false, allowWriteUrlPatterns: [] },
    },
  });
});

test('loginUrlPattern ausente fica null', () => {
  const r = validateRunRequest({ url: 'https://example.com', scenarios: ['load'] });
  assert.equal(r.value.config.loginUrlPattern, null);
});

test('loginUrlPattern texto é guardado sem espaços nas pontas', () => {
  const r = validateRunRequest({ url: 'https://example.com', scenarios: ['load'], loginUrlPattern: ' /login ' });
  assert.equal(r.ok, true);
  assert.equal(r.value.config.loginUrlPattern, '/login');
});

test('loginUrlPattern número é recusado', () => {
  expectError(
    { url: 'https://example.com', scenarios: ['load'], loginUrlPattern: 123 },
    'O padrão de URL de login deve ser um texto de até 200 caracteres.',
  );
});
