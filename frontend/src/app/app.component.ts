import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, switchMap, takeWhile, timer } from 'rxjs';
import { ApiService, Comparison, CreateRunRequest, Run, RunSummary } from './api.service';
import { chartPoints } from './chart';
import { LOAD_METRIC_KEYS, LOAD_METRIC_LABELS, SCENARIO_LABELS, STATUS_LABELS, VERDICT_LABELS, fmt } from './labels';

const FINAL_STATUSES = ['done', 'failed', 'cancelled'];
const ACTIVE_STATUSES = ['queued', 'running', 'waiting_login'];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit, OnDestroy {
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
  };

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
