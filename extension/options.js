// Página de opções: lê e grava `chrome.storage.local`, validando antes de salvar.
import { CAMPOS_DO_DOMINIO, PADRAO, validarOpcoes } from './lib/opcoes.js';

const $ = (id) => document.getElementById(id);
const CAMPOS_SIMPLES = ['codigo', 'porta', 'intervaloAmostraMs', 'intervaloEnvioMs'];
const ROTULOS = {
  dominio: ['Domínio', 'exemplo.com.br'],
  priceSelector: ['Seletor do preço', '.cotacao-atual'],
  wsUrlFilter: ['Filtro de WebSocket (parte da URL)', 'stream.exemplo.com.br'],
  listSelector: ['Seletor da lista', '#lista-de-ativos'],
  rowSelector: ['Seletor das linhas da lista', 'tr'],
  loginPath: ['Trecho da URL de login', '/login'],
};

function criarDominio(dados = {}, indice) {
  const caixa = document.createElement('fieldset');
  caixa.dataset.indice = String(indice);
  const legenda = document.createElement('legend');
  legenda.textContent = `Domínio ${indice + 1}`;
  caixa.append(legenda);
  for (const campo of ['dominio', ...CAMPOS_DO_DOMINIO]) {
    const [rotulo, exemplo] = ROTULOS[campo];
    const label = document.createElement('label');
    label.textContent = rotulo;
    const input = document.createElement('input');
    input.dataset.campo = campo;
    input.placeholder = exemplo;
    input.value = dados[campo] ?? '';
    input.autocomplete = 'off';
    const erro = document.createElement('p');
    erro.className = 'erro';
    erro.dataset.erro = `dominios.${indice}.${campo}`;
    caixa.append(label, input, erro);
  }
  const remover = document.createElement('button');
  remover.type = 'button';
  remover.textContent = 'Remover este domínio';
  remover.addEventListener('click', () => {
    caixa.remove();
    renumerar();
  });
  caixa.append(remover);
  return caixa;
}

function renumerar() {
  [...$('dominios').children].forEach((caixa, i) => {
    caixa.dataset.indice = String(i);
    caixa.querySelector('legend').textContent = `Domínio ${i + 1}`;
    caixa.querySelectorAll('[data-erro]').forEach((p) => {
      p.dataset.erro = `dominios.${i}.${p.dataset.erro.split('.').pop()}`;
    });
  });
}

function preencher(opcoes) {
  for (const campo of CAMPOS_SIMPLES) $(campo).value = opcoes[campo] ?? '';
  $('dominios').replaceChildren(...(opcoes.dominios ?? []).map((d, i) => criarDominio(d, i)));
}

function ler() {
  const bruto = Object.fromEntries(CAMPOS_SIMPLES.map((c) => [c, $(c).value]));
  bruto.dominios = [...$('dominios').children].map((caixa) =>
    Object.fromEntries([...caixa.querySelectorAll('input')].map((i) => [i.dataset.campo, i.value])),
  );
  return bruto;
}

function mostrarErros(erros) {
  document.querySelectorAll('[data-erro]').forEach((p) => {
    p.textContent = erros[p.dataset.erro] ?? '';
  });
}

function resultado(texto, classe) {
  const r = $('resultado');
  r.textContent = texto;
  r.className = classe;
}

$('adicionar').addEventListener('click', () => {
  const n = $('dominios').children.length;
  $('dominios').append(criarDominio({}, n));
});

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = validarOpcoes(ler());
  mostrarErros(r.erros);
  if (!r.ok) return resultado('Corrija os campos marcados antes de salvar.', 'falha');
  await chrome.storage.local.set({ opcoes: r.valor });
  preencher(r.valor); // mostra o que foi salvo, já normalizado
  resultado('Opções salvas.', 'ok');
});

const { opcoes } = await chrome.storage.local.get('opcoes');
preencher({ ...PADRAO, ...(opcoes ?? {}) });
