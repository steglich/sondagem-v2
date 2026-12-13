// Verificador da extensão (design D14): sintaxe dos .js e termos que a extensão nunca pode usar.
// Uso: `node scripts/check.js [pasta]`. Sem argumento, confere a própria extensão.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { arquivosDaExtensao, copiasDoBuild } from './arquivos.js';

// A extensão só observa: nada de enviar entrada, navegar, interceptar rede ou ler cookies.
export const TERMOS_PROIBIDOS = [
  { nome: 'Input.', regex: /Input\./ },
  { nome: 'Page.navigate', regex: /Page\.navigate(?!\w)/ }, // `Page.navigatedWithinDocument` é permitido
  { nome: 'Page.reload', regex: /Page\.reload/ },
  { nome: 'Fetch.', regex: /Fetch\./ },
  { nome: 'Network.', regex: /Network\./ },
  { nome: 'chrome.cookies', regex: /chrome\.cookies/ },
  { nome: '<all_urls>', regex: /<all_urls>/ },
  { nome: '*://*/*', regex: /\*:\/\/\*\/\*/ },
];

export function verificar(pasta) {
  const erros = [];
  // Confere exatamente o que o build copia: os arquivos da extensão e as cópias de fora dela.
  const alvos = [
    ...arquivosDaExtensao(pasta).map((arquivo) => ({ arquivo, caminho: join(pasta, arquivo) })),
    ...copiasDoBuild(pasta).map((c) => ({ arquivo: c.destino, caminho: c.origem })),
  ];
  for (const { arquivo, caminho } of alvos) {
    if (/\.(png|ico)$/.test(arquivo)) continue;
    const texto = readFileSync(caminho, 'utf8');
    for (const { nome, regex } of TERMOS_PROIBIDOS) {
      if (regex.test(texto)) erros.push(`${arquivo}: termo proibido ${nome}`);
    }
    if (arquivo.endsWith('.js')) {
      try {
        execFileSync(process.execPath, ['--check', caminho], { stdio: 'pipe' });
      } catch (e) {
        erros.push(`${arquivo}: erro de sintaxe\n${String(e.stderr || e.message).split('\n').slice(0, 4).join('\n')}`);
      }
    }
  }
  return erros;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pasta = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const erros = verificar(pasta);
  if (erros.length) {
    console.error(erros.join('\n'));
    console.error(`extension: ${erros.length} problema(s)`);
    process.exit(1);
  }
  console.log('extension: verificação ok');
}
