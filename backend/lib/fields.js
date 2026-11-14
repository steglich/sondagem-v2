// Retorna { value } ou { error }.
export function intField(raw, { label, min, max, def }) {
  if (raw === undefined || raw === null || raw === '') return { value: def };
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    return { error: `${label} deve ser um número inteiro de ${min} a ${max}.` };
  }
  return { value: raw };
}
