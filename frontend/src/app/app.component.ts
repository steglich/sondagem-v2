import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, switchMap, takeWhile, timer } from 'rxjs';
import { ApiService, CreateRunRequest, Run, RunSummary } from './api.service';
import { chartPoints } from './chart';
import { SCENARIO_LABELS, STATUS_LABELS, VERDICT_LABELS, fmt } from './labels';

const FINAL_STATUSES = ['done', 'failed'];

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

  form = {
    url: '',
    requireLogin: false,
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

  leakPoints = computed(() => {
    const leak = this.current()?.results.leak;
    return leak ? chartPoints(leak.samples.map((s) => s.heapMB)) : '';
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

  private message(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) return 'Não foi possível falar com a API. Ela está no ar em http://localhost:3000?';
      if (err.error && typeof err.error.error === 'string') return err.error.error;
    }
    return 'Erro inesperado.';
  }
}
