export const STATUS_LABELS: Record<string, string> = {
  queued: 'Na fila',
  running: 'Executando',
  waiting_login: 'Aguardando login',
  done: 'Concluída',
  failed: 'Falhou',
  cancelled: 'Cancelada',
};

export const SCENARIO_LABELS: Record<string, string> = {
  load: 'Carregamento',
  leak: 'Vazamento de memória',
  'broker-startup': 'Home broker — Inicialização',
  'broker-saved-session': 'Home broker — Sessão salva',
  'broker-streaming': 'Home broker — Streaming de cotações',
  'broker-book': 'Home broker — Livro de ofertas e negócios',
  'broker-ticker-switch': 'Home broker — Troca de ativos',
  'broker-chart-interval': 'Home broker — Troca de intervalo do gráfico',
  'broker-search': 'Home broker — Busca de ativo',
  'broker-favorites': 'Home broker — Lista de favoritos',
  'broker-navigation': 'Home broker — Navegação entre telas',
  'broker-details': 'Home broker — Abrir e fechar detalhes',
  'broker-big-list': 'Home broker — Lista grande',
  'broker-sort-filter': 'Home broker — Ordenação e filtro',
  'broker-network-drop': 'Home broker — Queda e volta da rede',
  'broker-resize': 'Home broker — Redimensionamento',
};

export const VERDICT_LABELS: Record<string, string> = {
  suspect: 'Suspeita de vazamento',
  ok: 'Sem crescimento relevante',
};

export const LOAD_METRIC_LABELS: Record<string, string> = {
  ttfbMs: 'TTFB (ms)',
  fcpMs: 'FCP (ms)',
  domContentLoadedMs: 'DOMContentLoaded (ms)',
  loadMs: 'Load (ms)',
  heapMB: 'Heap (MB)',
  domNodes: 'Nós DOM',
};

export const LOAD_METRIC_KEYS = Object.keys(LOAD_METRIC_LABELS);

// Número em pt-BR com até `digits` casas; '—' para null/undefined.
export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('pt-BR', { maximumFractionDigits: digits });
}
