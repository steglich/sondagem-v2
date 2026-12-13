import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificar } from '../scripts/check.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');

function pastaCom(arquivos) {
  const pasta = mkdtempSync(join(tmpdir(), 'ext-'));
  for (const [nome, texto] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(pasta, nome)), { recursive: true });
    writeFileSync(join(pasta, nome), texto);
  }
  return pasta;
}

const MANIFEST = '{"manifest_version":3,"permissions":["debugger"]}';

test('a própria extensão passa na verificação', () => {
  assert.deepEqual(verificar(raiz), []);
});

test('pasta limpa passa', () => {
  assert.deepEqual(verificar(pastaCom({ 'manifest.json': MANIFEST, 'background.js': 'export const a = 1;' })), []);
});

test('Page.navigate falha', () => {
  const erros = verificar(pastaCom({ 'manifest.json': MANIFEST, 'lib/x.js': "const c = 'Page.navigate';" }));
  assert.equal(erros.length, 1);
  assert.match(erros[0], /Page\.navigate/);
});

test('Page.navigatedWithinDocument é permitido', () => {
  const pasta = pastaCom({ 'manifest.json': MANIFEST, 'lib/x.js': "const e = 'Page.navigatedWithinDocument';" });
  assert.deepEqual(verificar(pasta), []);
});

test('<all_urls> no manifest falha', () => {
  const erros = verificar(pastaCom({ 'manifest.json': '{"host_permissions":["<all_urls>"]}' }));
  assert.match(erros.join(), /<all_urls>/);
});

test('cada termo proibido é barrado', () => {
  for (const termo of ['Input.dispatchMouseEvent', 'Page.reload', 'Fetch.enable', 'Network.enable', 'chrome.cookies.getAll', '*://*/*']) {
    const erros = verificar(pastaCom({ 'manifest.json': MANIFEST, 'lib/x.js': `const t = '${termo}';` }));
    assert.equal(erros.length, 1, termo);
  }
});

test('erro de sintaxe falha', () => {
  const erros = verificar(pastaCom({ 'manifest.json': MANIFEST, 'lib/x.js': 'const = ;' }));
  assert.match(erros.join(), /erro de sintaxe/);
});

test('arquivos fora da lista (testes, simulador) não são verificados', () => {
  const pasta = pastaCom({ 'manifest.json': MANIFEST, 'tests/x.js': "'Page.navigate'", 'sim/y.js': "'Network.'" });
  assert.deepEqual(verificar(pasta), []);
});
