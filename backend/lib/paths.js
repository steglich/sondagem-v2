import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Lida a cada chamada (e não na carga do módulo) para os testes poderem trocar a pasta.
export function dataDir() {
  return process.env.SONDAGEM_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
}
