import { SCENARIOS } from '../scenarios/index.js';

const fail = (error) => ({ ok: false, error });

export function validateRunRequest(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return fail('O corpo deve ser um objeto JSON.');
  }
  if (typeof body.url !== 'string' || body.url.trim() === '') return fail('Informe a URL.');
  let parsed;
  try {
    parsed = new URL(body.url.trim());
  } catch {
    return fail('URL inválida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return fail('A URL deve começar com http:// ou https://.');
  }
  if (!Array.isArray(body.scenarios) || body.scenarios.length === 0) {
    return fail('Escolha pelo menos um teste.');
  }
  for (const id of body.scenarios) {
    if (typeof id !== 'string' || !Object.hasOwn(SCENARIOS, id)) {
      return fail(`Teste desconhecido: ${String(id)}.`);
    }
  }
  if (body.requireLogin !== undefined && typeof body.requireLogin !== 'boolean') {
    return fail('O campo requireLogin deve ser true ou false.');
  }
  const scenarios = Object.keys(SCENARIOS).filter((id) => body.scenarios.includes(id));
  const config = {};
  for (const id of scenarios) {
    const r = SCENARIOS[id].validate(body);
    if (r.error) return fail(r.error);
    Object.assign(config, r.config);
  }
  return {
    ok: true,
    value: { url: parsed.href, requireLogin: body.requireLogin === true, scenarios, config },
  };
}
