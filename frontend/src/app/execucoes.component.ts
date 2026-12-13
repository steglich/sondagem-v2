import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, switchMap, takeWhile, timer } from 'rxjs';
import { ApiService, BrokerResult, Comparison, CreateRunRequest, ResultSeries, Run, RunSummary } from './api.service';
import { chartPoints } from './chart';
import { LOAD_METRIC_KEYS, LOAD_METRIC_LABELS, SCENARIO_LABELS, STATUS_LABELS, VERDICT_LABELS, fmt } from './labels';

const FINAL_STATUSES = ['done', 'failed', 'cancelled'];
const ACTIVE_STATUSES = ['queued', 'running', 'waiting_login'];

type BrokerValue = string | number | boolean | null;

export interface BrokerScenarioOption { id: string; label: string; fields: string[]; }
export interface BrokerFieldOption {
  name: string;
  label: string;
  type: 'text' | 'number' | 'checkbox' | 'lines'; // 'lines': uma linha por item (seletores podem ter vírgula)
  placeholder?: string;
  hint?: string;
}

// Mesmas listas de campos (obrigatórios + opcionais) usadas pelo backend. A fase 6 acrescenta entradas.
const BROKER_SCENARIOS: BrokerScenarioOption[] = [
  { id: 'broker-startup', label: 'Inicialização', fields: ['priceSelector', 'wsUrlFilter', 'repeats', 'firstQuoteTimeoutSeconds'] },
  { id: 'broker-saved-session', label: 'Sessão salva', fields: ['priceSelector', 'readySelector', 'repeats', 'firstQuoteTimeoutSeconds'] },
  {
    id: 'broker-streaming', label: 'Streaming de cotações',
    fields: ['priceSelector', 'wsUrlFilter', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds', 'captureTrace'],
  },
  {
    id: 'broker-book', label: 'Livro de ofertas e negócios',
    fields: ['bookSelector', 'tradesSelector', 'rowSelector', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds'],
  },
  // Fase 6 — cenários de interação
  {
    id: 'broker-ticker-switch', label: 'Troca de ativos',
    fields: ['tickerSelector', 'chartSelector', 'symbolSelector', 'iterations', 'leakThresholdMB', 'firstQuoteTimeoutSeconds'],
  },
  {
    id: 'broker-chart-interval', label: 'Troca de intervalo do gráfico',
    fields: ['intervalSelectors', 'chartSelector', 'iterations', 'leakThresholdMB', 'firstQuoteTimeoutSeconds'],
  },
  {
    id: 'broker-search', label: 'Busca de ativo',
    fields: ['searchInputSelector', 'searchQuery', 'suggestionsSelector', 'suggestionItemSelector', 'iterations', 'leakThresholdMB'],
  },
  {
    id: 'broker-favorites', label: 'Lista de favoritos',
    fields: ['favoriteAddSelector', 'favoriteRemoveSelector', 'favoritesListSelector', 'iterations', 'leakThresholdMB'],
  },
  { id: 'broker-navigation', label: 'Navegação entre telas', fields: ['screenSelectors', 'contentSelector', 'iterations', 'leakThresholdMB'] },
  {
    id: 'broker-details', label: 'Abrir e fechar detalhes',
    fields: ['detailsOpenSelector', 'detailsCloseSelector', 'detailsSelector', 'iterations', 'leakThresholdMB'],
  },
  {
    id: 'broker-big-list', label: 'Lista grande',
    fields: ['listSelector', 'rowSelector', 'scrollSteps', 'scrollStepPx', 'firstQuoteTimeoutSeconds'],
  },
  {
    id: 'broker-sort-filter', label: 'Ordenação e filtro',
    fields: ['sortSelectors', 'tableSelector', 'filterInputSelector', 'filterText', 'iterations', 'leakThresholdMB'],
  },
  {
    id: 'broker-network-drop', label: 'Queda e volta da rede',
    fields: ['priceSelector', 'wsUrlFilter', 'offlineSeconds', 'errorSelector', 'repeats', 'firstQuoteTimeoutSeconds'],
  },
  { id: 'broker-resize', label: 'Redimensionamento', fields: ['viewports', 'iterations'] },
];

const BROKER_FIELDS: BrokerFieldOption[] = [
  { name: 'priceSelector', label: 'Seletor do elemento de preço', type: 'text', placeholder: '#preco' },
  { name: 'wsUrlFilter', label: 'Filtro de URL do WebSocket (opcional)', type: 'text', placeholder: '/cotacoes' },
  { name: 'readySelector', label: 'Seletor de tela pronta (opcional)', type: 'text' },
  { name: 'bookSelector', label: 'Seletor do livro de ofertas', type: 'text', placeholder: '#book' },
  { name: 'tradesSelector', label: 'Seletor da lista de negócios (opcional)', type: 'text', placeholder: '#negocios' },
  { name: 'rowSelector', label: 'Seletor de linha', type: 'text', placeholder: 'tr' },
  { name: 'observeSeconds', label: 'Duração da observação (s)', type: 'number', hint: 'recomendado: 120 a 300' },
  { name: 'sampleIntervalSeconds', label: 'Intervalo entre amostras (s)', type: 'number' },
  { name: 'firstQuoteTimeoutSeconds', label: 'Espera pela primeira cotação (s)', type: 'number' },
  { name: 'repeats', label: 'Repetições', type: 'number' },
  { name: 'captureTrace', label: 'Detalhar tarefas longas (trace)', type: 'checkbox' },
  // Fase 6
  { name: 'tickerSelector', label: 'Seletor dos ativos (lista)', type: 'text', placeholder: '.ticker' },
  { name: 'chartSelector', label: 'Seletor do gráfico', type: 'text', placeholder: '#grafico' },
  { name: 'symbolSelector', label: 'Seletor do código do ativo (opcional)', type: 'text', placeholder: '#ativo' },
  { name: 'intervalSelectors', label: 'Seletores de intervalo (um por linha)', type: 'lines' },
  { name: 'searchInputSelector', label: 'Seletor do campo de busca', type: 'text', placeholder: '#busca' },
  { name: 'searchQuery', label: 'Texto da busca', type: 'text', placeholder: 'PETR' },
  { name: 'suggestionsSelector', label: 'Seletor da área de sugestões', type: 'text' },
  { name: 'suggestionItemSelector', label: 'Seletor de uma sugestão (opcional)', type: 'text' },
  { name: 'favoriteAddSelector', label: 'Seletor de adicionar favorito', type: 'text' },
  { name: 'favoriteRemoveSelector', label: 'Seletor de remover favorito', type: 'text' },
  { name: 'favoritesListSelector', label: 'Seletor da lista de favoritos (opcional)', type: 'text', placeholder: 'body' },
  { name: 'screenSelectors', label: 'Seletores das telas do menu (um por linha)', type: 'lines' },
  { name: 'contentSelector', label: 'Seletor da área de conteúdo', type: 'text' },
  { name: 'detailsOpenSelector', label: 'Seletor que abre os detalhes', type: 'text' },
  { name: 'detailsCloseSelector', label: 'Seletor que fecha os detalhes', type: 'text' },
  { name: 'detailsSelector', label: 'Seletor do painel de detalhes', type: 'text' },
  { name: 'listSelector', label: 'Seletor da lista grande', type: 'text' },
  { name: 'scrollSteps', label: 'Passos de rolagem', type: 'number' },
  { name: 'scrollStepPx', label: 'Pixels por passo', type: 'number' },
  { name: 'sortSelectors', label: 'Seletores de ordenação (um por linha)', type: 'lines' },
  { name: 'tableSelector', label: 'Seletor da tabela', type: 'text' },
  { name: 'filterInputSelector', label: 'Seletor do campo de filtro (opcional)', type: 'text' },
  { name: 'filterText', label: 'Texto do filtro (opcional)', type: 'text' },
  { name: 'offlineSeconds', label: 'Tempo sem rede (s)', type: 'number' },
  { name: 'errorSelector', label: 'Seletor do aviso de erro (opcional)', type: 'text' },
  { name: 'viewports', label: 'Tamanhos de janela (um por linha, ex.: 1366x768)', type: 'lines', placeholder: '1366x768' },
  { name: 'iterations', label: 'Repetições da interação', type: 'number' },
  { name: 'leakThresholdMB', label: 'Limite (MB por repetição)', type: 'number' },
];

const BROKER_DEFAULTS: Record<string, BrokerValue> = {
  priceSelector: '', wsUrlFilter: '', readySelector: '', bookSelector: '', tradesSelector: '', rowSelector: 'tr',
  observeSeconds: 120, sampleIntervalSeconds: 10, firstQuoteTimeoutSeconds: 30, repeats: 3, captureTrace: false,
  tickerSelector: '', chartSelector: '', symbolSelector: '', intervalSelectors: '', searchInputSelector: '',
  searchQuery: '', suggestionsSelector: '', suggestionItemSelector: '', favoriteAddSelector: '',
  favoriteRemoveSelector: '', favoritesListSelector: '', screenSelectors: '', contentSelector: '',
  detailsOpenSelector: '', detailsCloseSelector: '', detailsSelector: '', listSelector: '', scrollSteps: 30,
  scrollStepPx: 600, sortSelectors: '', tableSelector: '', filterInputSelector: '', filterText: '',
  offlineSeconds: 5, errorSelector: '', viewports: '', iterations: 10, leakThresholdMB: 0.1,
};

@Component({
  selector: 'app-execucoes',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './execucoes.component.html',
  styleUrl: './execucoes.component.css',
})
export class ExecucoesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private tracking?: Subscription;

  history = signal<RunSummary[]>([]);
  current = signal<Run | null>(null);
  error = signal<string | null>(null);
  submitting = signal(false);
  selected = signal<string[]>([]);
  comparison = signal<Comparison | null>(null);

  form = {
    url: '',
    requireLogin: false,
    loginUrlPattern: '',
    load: true,
    leak: false,
    loadRepeats: 3 as number | null,
    leakIterations: 10 as number | null,
    actionSelector: '',
    leakThresholdMB: 0.1 as number | null,
    brokerSelected: {} as Record<string, boolean>,
    broker: { ...BROKER_DEFAULTS } as Record<string, BrokerValue>,
    blockWrites: true,
    allowWrite: '',
  };

  brokerScenarios = BROKER_SCENARIOS;
  brokerFields = BROKER_FIELDS;

  statusLabels = STATUS_LABELS;
  scenarioLabels = SCENARIO_LABELS;
  verdictLabels = VERDICT_LABELS;
  fmt = fmt;
  loadMetricKeys = LOAD_METRIC_KEYS;
  loadMetricLabels = LOAD_METRIC_LABELS;

  leakPoints = computed(() => {
    const leak = this.current()?.results.leak;
    return leak ? chartPoints(leak.samples.map((s) => s.heapMB)) : '';
  });

  brokerResults = computed(() =>
    Object.entries(this.current()?.results ?? {})
      .filter(([id, result]) => id.startsWith('broker-') && result)
      .map(([id, result]) => [id, result as BrokerResult] as const),
  );

  // Gráficos de heap de A e B na mesma escala, para sobrepor.
  comparePoints = computed(() => {
    const cmp = this.comparison();
    const leakA = cmp?.a.results.leak;
    const leakB = cmp?.b.results.leak;
    if (!leakA || !leakB) return null;
    const valuesA = leakA.samples.map((s) => s.heapMB);
    const valuesB = leakB.samples.map((s) => s.heapMB);
    const all = [...valuesA, ...valuesB];
    if (all.length === 0) return null;
    const min = Math.min(...all);
    const max = Math.max(...all);
    return { a: chartPoints(valuesA, 600, 200, 24, min, max), b: chartPoints(valuesB, 600, 200, 24, min, max) };
  });

  ngOnInit(): void { this.loadHistory(); }
  ngOnDestroy(): void { this.tracking?.unsubscribe(); }

  loadHistory(): void {
    this.api.listRuns().subscribe({
      next: (list) => this.history.set(list),
      error: (err) => this.error.set(this.message(err)),
    });
  }

  submit(): void {
    const scenarios: string[] = [];
    if (this.form.load) scenarios.push('load');
    if (this.form.leak) scenarios.push('leak');
    const body: CreateRunRequest = {
      url: this.form.url.trim(),
      requireLogin: this.form.requireLogin,
      scenarios,
    };
    if (this.form.loginUrlPattern.trim()) body.loginUrlPattern = this.form.loginUrlPattern.trim();
    const brokerIds = this.selectedBrokerScenarios().map((s) => s.id);
    if (brokerIds.length > 0) {
      scenarios.push(...brokerIds);
      const broker: Record<string, string | number | boolean | string[]> = {};
      for (const field of this.visibleBrokerFields()) {
        const value = this.form.broker[field.name];
        if (value === null || value === undefined) continue;
        if (field.type === 'lines') {
          // Uma linha por item; vazio não é enviado (o backend aplica o padrão).
          const items = String(value).split('\n').map((v) => v.trim()).filter((v) => v);
          if (items.length) broker[field.name] = items;
        } else if (typeof value === 'string') {
          if (value.trim()) broker[field.name] = value.trim();
        } else {
          broker[field.name] = value;
        }
      }
      body.broker = broker;
      body.blockWrites = this.form.blockWrites;
      body.allowWriteUrlPatterns = this.form.allowWrite.split(',').map((p) => p.trim()).filter((p) => p);
    }
    if (this.form.load && this.form.loadRepeats !== null) body.loadRepeats = this.form.loadRepeats;
    if (this.form.leak) {
      if (this.form.leakIterations !== null) body.leakIterations = this.form.leakIterations;
      if (this.form.leakThresholdMB !== null) body.leakThresholdMB = this.form.leakThresholdMB;
      body.actionSelector = this.form.actionSelector.trim();
    }
    this.error.set(null);
    this.submitting.set(true);
    this.api.createRun(body).subscribe({
      next: (run) => {
        this.submitting.set(false);
        this.current.set(run);
        this.loadHistory();
        this.track(run.id);
      },
      error: (err) => {
        this.submitting.set(false);
        this.error.set(this.message(err));
      },
    });
  }

  // Abre uma execução (do histórico) e acompanha se ainda não terminou.
  open(id: string): void {
    this.error.set(null);
    this.track(id);
  }

  track(id: string): void {
    this.tracking?.unsubscribe();
    this.tracking = timer(0, 1000)
      .pipe(
        switchMap(() => this.api.getRun(id)),
        takeWhile((run) => !FINAL_STATUSES.includes(run.status), true),
      )
      .subscribe({
        next: (run) => this.current.set(run),
        error: (err) => this.error.set(this.message(err)),
        complete: () => this.loadHistory(),
      });
  }

  continueLogin(): void {
    const run = this.current();
    if (!run) return;
    this.api.continueRun(run.id).subscribe({
      error: (err) => this.error.set(this.message(err)),
    });
  }

  selectedBrokerScenarios(): BrokerScenarioOption[] {
    return this.brokerScenarios.filter((s) => this.form.brokerSelected[s.id]);
  }

  // Campos usados por pelo menos um cenário de home broker marcado.
  visibleBrokerFields(): BrokerFieldOption[] {
    const used = new Set(this.selectedBrokerScenarios().flatMap((s) => s.fields));
    return this.brokerFields.filter((f) => used.has(f.name));
  }

  seriesPoints(series: ResultSeries): string {
    return chartPoints(series.points.map((p) => p.y));
  }

  // Texto (ex.: tamanho da janela) aparece como está; número passa por fmt.
  cell(value: number | string | null | undefined): string {
    if (typeof value === 'number') return fmt(value, 2);
    return value === null || value === undefined ? '—' : value;
  }

  scenarioLabel(id: string): string {
    return this.scenarioLabels[id] || id;
  }

  isActive(status: string): boolean {
    return ACTIVE_STATUSES.includes(status);
  }

  cancel(): void {
    const run = this.current();
    if (!run) return;
    // O acompanhamento continua e para sozinho ao ver `cancelled`.
    this.api.cancelRun(run.id).subscribe({
      next: (updated) => this.current.set(updated),
      error: (err) => this.error.set(this.message(err)),
    });
  }

  // Mantém no máximo 2 marcadas; ao marcar a 3ª, descarta a mais antiga da seleção.
  toggleSelected(id: string): void {
    const list = this.selected();
    if (list.includes(id)) {
      this.selected.set(list.filter((x) => x !== id));
    } else {
      this.selected.set([...list, id].slice(-2));
    }
  }

  compare(): void {
    const ids = this.selected();
    if (ids.length !== 2) return;
    const created = (id: string) => this.history().find((h) => h.id === id)?.createdAt ?? '';
    const [a, b] = [...ids].sort((x, y) => created(x).localeCompare(created(y))); // mais antiga = A
    this.error.set(null);
    this.api.compareRuns(a, b).subscribe({
      next: (cmp) => this.comparison.set(cmp),
      error: (err) => this.error.set(this.message(err)),
    });
  }

  fmtPct(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return `${value > 0 ? '+' : ''}${fmt(value, 1)}%`;
  }

  private message(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) return 'Não foi possível falar com a API. Ela está no ar em http://localhost:3000?';
      if (err.error && typeof err.error.error === 'string') return err.error.error;
    }
    return 'Erro inesperado.';
  }
}
