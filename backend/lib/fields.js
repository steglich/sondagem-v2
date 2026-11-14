// Retorna { value } ou { error }.
export function intField(raw, { label, min, max, def }) {
  if (raw === undefined || raw === null || raw === '') return { value: def };
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    return { error: `${label} deve ser um número inteiro de ${min} a ${max}.` };
  }
  return { value: raw };
}

export function numberField(raw, { label, minExclusive, max, def }) {
  if (raw === undefined || raw === null || raw === '') return { value: def };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= minExclusive || raw > max) {
    return { error: `${label} deve ser um número maior que ${minExclusive} e até ${max}.` };
  }
  return { value: raw };
}

// required: true => erro quando ausente/vazio. Retorna o texto sem espaços nas pontas.
export function textField(raw, { label, required = false, maxLength = 500 }) {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return required ? { error: `Informe ${label}.` } : { value: null };
  }
  if (typeof raw !== 'string' || raw.length > maxLength) {
    return { error: `${label} deve ser um texto de até ${maxLength} caracteres.` };
  }
  return { value: raw.trim() };
}

export function boolField(raw, { label, def }) {
  if (raw === undefined || raw === null) return { value: def };
  if (typeof raw !== 'boolean') return { error: `${label} deve ser true ou false.` };
  return { value: raw };
}
