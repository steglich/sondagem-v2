export const STATUS_LABELS: Record<string, string> = {
  queued: 'Na fila',
  running: 'Executando',
  waiting_login: 'Aguardando login',
  done: 'Concluída',
  failed: 'Falhou',
};

export const SCENARIO_LABELS: Record<string, string> = {
  load: 'Carregamento',
  leak: 'Vazamento de memória',
};

export const VERDICT_LABELS: Record<string, string> = {
  suspect: 'Suspeita de vazamento',
  ok: 'Sem crescimento relevante',
};

// Número em pt-BR com até `digits` casas; '—' para null/undefined.
export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('pt-BR', { maximumFractionDigits: digits });
}
