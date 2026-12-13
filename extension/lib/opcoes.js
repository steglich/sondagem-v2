// Opções da extensão: valores padrão e validação. Tudo o que é aceito aqui precisa ser aceito
// pelo aplicativo (src-tauri/src/protocol.rs e server.rs), senão o início falha sem explicação.
import { normalizarDominio } from './dominio.js';

export const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31 símbolos, sem 0 O 1 I L
export const PORTA_PADRAO = 47823;
export const LIMITE_TEXTO = 200;

export const PADRAO = Object.freeze({
  codigo: '',
  porta: PORTA_PADRAO,
  intervaloAmostraMs: 1000,
  intervaloEnvioMs: 5000,
  dominios: [],
});

export const CAMPOS_DO_DOMINIO = ['priceSelector', 'wsUrlFilter', 'listSelector', 'rowSelector', 'loginPath'];

/** Maiúsculas e sem espaços nas pontas: o servidor compara os bytes exatos. */
export function normalizarCodigo(texto) {
  return String(texto ?? '').trim().toUpperCase();
}

export function codigoValido(codigo) {
  return new RegExp(`^[${ALFABETO}]{4}-[${ALFABETO}]{4}$`).test(codigo);
}

function inteiroEntre(valor, min, max) {
  const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function textoCurto(valor) {
  const t = String(valor ?? '').trim();
  return [...t].length <= LIMITE_TEXTO && ![...t].some((c) => c < ' ' || c === '\x7f') ? t : null;
}

/**
 * Valida as opções digitadas. Devolve `{ ok, erros, valor }`: `erros` mapeia o campo
 * (`codigo`, `porta`, `dominios.0.dominio`…) à mensagem, e `valor` traz o que será salvo.
 */
export function validarOpcoes(bruto) {
  const erros = {};
  const valor = { ...PADRAO, dominios: [] };

  const codigo = normalizarCodigo(bruto?.codigo);
  if (codigo === '' || codigoValido(codigo)) valor.codigo = codigo;
  else erros.codigo = 'O código tem o formato XXXX-XXXX, como aparece na tela de pareamento do aplicativo.';

  const porta = inteiroEntre(bruto?.porta ?? PADRAO.porta, 1024, 65535);
  if (porta === null) erros.porta = 'A porta deve ser um número entre 1024 e 65535.';
  else valor.porta = porta;

  const amostra = inteiroEntre(bruto?.intervaloAmostraMs ?? PADRAO.intervaloAmostraMs, 500, 10000);
  if (amostra === null) erros.intervaloAmostraMs = 'O intervalo de amostra deve ficar entre 500 e 10000 ms.';
  else valor.intervaloAmostraMs = amostra;

  const envio = inteiroEntre(bruto?.intervaloEnvioMs ?? PADRAO.intervaloEnvioMs, 1000, 30000);
  if (envio === null) erros.intervaloEnvioMs = 'O intervalo de envio deve ficar entre 1000 e 30000 ms.';
  else valor.intervaloEnvioMs = envio;

  const vistos = new Set();
  (bruto?.dominios ?? []).forEach((d, i) => {
    const dom = normalizarDominio(d?.dominio);
    const entrada = { dominio: dom.ok ? dom.valor : '' };
    if (!dom.ok) erros[`dominios.${i}.dominio`] = dom.erro;
    else if (vistos.has(dom.valor)) erros[`dominios.${i}.dominio`] = 'Este domínio já está na lista.';
    vistos.add(dom.valor);
    for (const campo of CAMPOS_DO_DOMINIO) {
      const t = textoCurto(d?.[campo]);
      if (t === null) erros[`dominios.${i}.${campo}`] = `Use no máximo ${LIMITE_TEXTO} caracteres, sem quebras de linha.`;
      entrada[campo] = t ?? '';
    }
    valor.dominios.push(entrada);
  });

  return { ok: Object.keys(erros).length === 0, erros, valor };
}
