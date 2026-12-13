// Lista única do que entra na extensão. O build copia exatamente isto e o verificador
// confere exatamente isto (e o manifest), nem mais nem menos.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// O que o build copia de fora do workspace. A fonte única do script da página fica no backend até
// a etapa 10, quando passa para `extension/src/`; ninguém edita a cópia.
export const COPIAS = [{ de: '../backend/instrumentation/page-script.js', para: 'lib/page-script.js' }];

const RAIZES = ['manifest.json', 'background.js', 'popup.html', 'popup.js', 'options.html', 'options.js', 'lib', 'icons'];

/** Cópias do build que existem a partir de `raiz`: `{ origem, destino }` (destino relativo à pasta da extensão). */
export function copiasDoBuild(raiz) {
  return COPIAS.map((c) => ({ origem: join(raiz, c.de), destino: c.para })).filter((c) => existsSync(c.origem));
}

export function arquivosDaExtensao(raiz) {
  const achados = [];
  const visitar = (caminho) => {
    if (statSync(caminho).isDirectory()) {
      for (const nome of readdirSync(caminho).sort()) visitar(join(caminho, nome));
    } else {
      achados.push(relative(raiz, caminho));
    }
  };
  for (const r of RAIZES) {
    const caminho = join(raiz, r);
    if (existsSync(caminho)) visitar(caminho);
  }
  return achados;
}
