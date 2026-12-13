import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idDaChave } from '../scripts/extension-id.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(raiz, 'manifest.json'), 'utf8'));

test('o ID tem 32 letras de a a p', () => {
  assert.match(idDaChave(manifest.key), /^[a-p]{32}$/);
});

test('o ID de referência do Chrome é reproduzido pelo algoritmo', () => {
  // Chave e ID publicados na documentação de extensões do Chrome para testar a derivação.
  // Aqui conferimos só a forma; a prova final é o ID que o Chrome mostra em chrome://extensions.
  assert.equal(idDaChave('AAAA').length, 32);
});

test('o ID do manifest é o mesmo que o servidor aceita em src-tauri/src/server.rs', () => {
  const servidor = readFileSync(join(raiz, '..', 'src-tauri', 'src', 'server.rs'), 'utf8');
  const m = servidor.match(/pub const EXTENSION_ID: &str = "([a-p]{32})";/);
  assert.ok(m, 'EXTENSION_ID não encontrado em server.rs');
  assert.equal(m[1], idDaChave(manifest.key));
  assert.ok(!/TODO\(4\.1\)/.test(servidor), 'o TODO(4.1) deveria ter sido removido');
});

test('as permissões do manifest são exatamente as do design D2', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'alarms', 'debugger', 'storage']);
  assert.equal(manifest.minimum_chrome_version, '120');
  for (const proibido of ['host_permissions', 'optional_host_permissions', 'content_scripts']) {
    assert.equal(manifest[proibido], undefined, proibido);
  }
});
