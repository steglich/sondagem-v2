// Lista única do que entra na extensão. O build copia exatamente isto e o verificador
// confere exatamente isto (e o manifest), nem mais nem menos.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const RAIZES = ['manifest.json', 'background.js', 'popup.html', 'popup.js', 'options.html', 'options.js', 'lib', 'icons'];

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
