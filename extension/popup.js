// Popup: mostra o estado da coleta e envia os comandos ao service worker. Reabrir o popup
// durante a coleta mostra o estado, o tempo e a contagem corretos, porque tudo vem de lá.
import { mapearPopup } from './lib/popup-estado.js';

const $ = (id) => document.getElementById(id);
// Marcar ação e forçar coleta entram nas etapas 5 e 6.
const RECURSOS = { acao: false, gc: false };

async function abaAtiva() {
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  return aba;
}

async function comandar(cmd, extra = {}) {
  return chrome.runtime.sendMessage({ cmd, ...extra });
}

const ACOES = {
  async iniciar() {
    const aba = await abaAtiva();
    return comandar('iniciar', { tabId: aba?.id, url: aba?.url });
  },
  parar: () => comandar('parar'),
  abrir_opcoes: () => chrome.runtime.openOptionsPage(),
};

function desenhar(estado) {
  const { texto, botoes, avisos } = mapearPopup(estado, RECURSOS);
  const p = $('texto');
  p.textContent = texto;
  p.className = estado.fase === 'erro' ? 'erro' : '';
  $('avisos').replaceChildren(
    ...avisos.map((a) => Object.assign(document.createElement('p'), { className: 'aviso', textContent: a })),
  );
  $('botoes').replaceChildren(
    ...botoes.map((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = b.rotulo;
      el.disabled = Boolean(b.desabilitado);
      el.addEventListener('click', async () => {
        el.disabled = true;
        await ACOES[b.id]?.();
        await atualizar();
      });
      return el;
    }),
  );
}

async function atualizar() {
  desenhar(await comandar('estado'));
}

await atualizar();
setInterval(atualizar, 1000);
