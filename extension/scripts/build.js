// Gera `extension/dist/`, a pasta que o Chrome carrega sem compactação. Sem bundler: copia.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arquivosDaExtensao } from './arquivos.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const saida = join(raiz, 'dist');

rmSync(saida, { recursive: true, force: true });
const arquivos = arquivosDaExtensao(raiz);
for (const arquivo of arquivos) {
  mkdirSync(dirname(join(saida, arquivo)), { recursive: true });
  cpSync(join(raiz, arquivo), join(saida, arquivo));
}
console.log(`extension/dist: ${arquivos.length} arquivos`);
