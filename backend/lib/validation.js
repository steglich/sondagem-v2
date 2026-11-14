import { SCENARIOS } from '../scenarios/index.js';
import { textField } from './fields.js';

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
  const pattern = textField(body.loginUrlPattern, { label: 'O padrão de URL de login', maxLength: 200 });
  if (pattern.error) return fail(pattern.error);
  if (body.blockWrites !== undefined && typeof body.blockWrites !== 'boolean') {
    return fail('O campo blockWrites deve ser true ou false.');
  }
  const allow = body.allowWriteUrlPatterns ?? [];
  if (!Array.isArray(allow) || allow.length > 20 ||
      allow.some((p) => typeof p !== 'string' || p.trim() === '' || p.length > 200)) {
    return fail('allowWriteUrlPatterns deve ser uma lista de até 20 textos de até 200 caracteres.');
  }
  const scenarios = Object.keys(SCENARIOS).filter((id) => body.scenarios.includes(id));
  const config = {};
  for (const id of scenarios) {
    const r = SCENARIOS[id].validate(body);
    if (r.error) return fail(r.error);
    const { broker, ...rest } = r.config;
    Object.assign(config, rest);
    if (broker) config.broker = { ...(config.broker || {}), ...broker };
  }
  config.loginUrlPattern = pattern.value; // texto ou null
  const hasBroker = scenarios.some((id) => id.startsWith('broker-'));
  config.blockWrites = body.blockWrites ?? hasBroker;
  config.allowWriteUrlPatterns = allow.map((p) => p.trim());
  return {
    ok: true,
    value: { url: parsed.href, requireLogin: body.requireLogin === true, scenarios, config },
  };
}
