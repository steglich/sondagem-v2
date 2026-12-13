// Service worker: liga o controlador aos globais do navegador. Os ouvintes são registrados
// no nível superior, de forma síncrona, para não perder o evento que acordou o worker.
import { timersDoNavegador } from './lib/ambiente.js';
import { criarControlador } from './lib/controlador.js';
// Cópia gerada pelo build a partir da fonte única do script da página (não existe em `extension/`).
import { pageInstrumentation } from './lib/page-script.js';
import { PADRAO, validarOpcoes } from './lib/opcoes.js';

async function lerOpcoes() {
  const { opcoes } = await chrome.storage.local.get('opcoes');
  return validarOpcoes({ ...PADRAO, ...(opcoes ?? {}) }).valor;
}

const controlador = criarControlador({
  chrome,
  WebSocketImpl: WebSocket,
  agora: () => Date.now(),
  timers: timersDoNavegador(),
  lerOpcoes,
  versao: chrome.runtime.getManifest().version,
  pageInstrumentation,
});

controlador.registrarListeners();
