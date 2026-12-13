// Regras de domínio: o que a extensão aceita monitorar. Espelha `host_valido` e
// `caminho_valido` de src-tauri/src/protocol.rs, para o que as opções aceitam nunca ser
// recusado pelo aplicativo.

export function hostValido(host) {
  if (typeof host !== 'string' || host.length === 0 || host.length > 253) return false;
  return host.split('.').every((rotulo) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(rotulo));
}

export const MSG_DOMINIO = 'Informe só o nome do host, sem protocolo nem caminho (por exemplo, exemplo.com.br).';

/** Normaliza o que o usuário digitou: `{ ok: true, valor }` ou `{ ok: false, erro }`. */
export function normalizarDominio(texto) {
  const valor = String(texto ?? '').trim().toLowerCase();
  if (!hostValido(valor)) return { ok: false, erro: MSG_DOMINIO };
  return { ok: true, valor };
}

/** `www.exemplo.com.br` casa com `exemplo.com.br`; `xexemplo.com.br` e `exemplo.com.br.outro.com` não. */
export function casaDominio(host, dominio) {
  const h = String(host).toLowerCase();
  const d = String(dominio).toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

/** Entre os domínios que casam, vale o mais específico (o mais longo). */
export function escolherConfig(host, dominios) {
  let melhor = null;
  for (const entrada of dominios ?? []) {
    if (casaDominio(host, entrada.dominio) && (!melhor || entrada.dominio.length > melhor.dominio.length)) {
      melhor = entrada;
    }
  }
  return melhor;
}

const MSG_NAO_MONITORAVEL =
  'Esta página não pode ser monitorada. Abra um site http ou https e clique em Iniciar de novo.';
const MSG_DOMINIO_FORA = 'Este domínio não está na lista. Inclua-o nas opções da extensão.';

/**
 * Decide se a aba pode ser monitorada. `url` pode ser `undefined` (páginas internas do
 * Chrome não revelam o endereço). Devolve host (sem porta), caminho (sem query nem
 * fragmento, até 200 caracteres) e a configuração do domínio.
 */
export function avaliarUrl(url, dominios) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, motivo: 'nao_monitoravel', mensagem: MSG_NAO_MONITORAVEL };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, motivo: 'nao_monitoravel', mensagem: MSG_NAO_MONITORAVEL };
  }
  const host = u.hostname.toLowerCase(); // `hostname`, nunca `host`: o servidor recusa porta
  if (!hostValido(host)) return { ok: false, motivo: 'nao_monitoravel', mensagem: MSG_NAO_MONITORAVEL };
  const config = escolherConfig(host, dominios);
  if (!config) return { ok: false, motivo: 'dominio_fora_da_lista', mensagem: MSG_DOMINIO_FORA };
  return { ok: true, host, urlPath: u.pathname.slice(0, 200), config };
}
