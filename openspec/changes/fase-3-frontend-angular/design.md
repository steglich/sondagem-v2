# Design

## Context

Estado esperado ao começar: backend completo das fases 1 e 2 (API em `http://localhost:3000/api`, CORS liberado para `http://localhost:4200`). Não existe pasta `frontend/`. O `package.json` da raiz lista só o workspace `backend`. Fonte: seção "Frontend Angular" do documento `openspec/Sondagem — documentação de construção.md`.

Contrato da API consumido (não muda nesta fase): `POST /api/runs`, `GET /api/runs`, `GET /api/runs/:id`, `POST /api/runs/:id/continue`. O formato da execução está no design da fase 1 (D5) e o de `results.leak` no design da fase 2 (D3).

## Goals / Non-Goals

**Goals:**
- Um único componente de tela (`AppComponent`) com formulário, painel e histórico.
- `ApiService` como único lugar que conhece o endereço da API.
- Acompanhamento com `timer` + `switchMap` + `takeWhile`.
- Verificação automática do fluxo principal por script (sem depender de olhar a tela).

**Non-Goals:**
- Roteamento, múltiplas páginas, biblioteca de componentes ou de gráficos.
- Testes unitários com Karma (o projeto é gerado com `--skip-tests`).
- SSE/WebSocket: o documento-fonte define consulta periódica.
- Recursos das fases 4 a 6.

## Decisions

### D1. Geração do projeto

Na **raiz do repositório**:

```bash
NG_CLI_ANALYTICS=false npx --yes @angular/cli@18 new frontend --standalone --routing=false --style=css --skip-git --skip-install --skip-tests --ssr=false --package-manager=npm
```

- Gera direto em `frontend/` (em vez de gerar numa pasta temporária e copiar, como sugere o documento-fonte): menos passos, mesmo resultado.
- `--skip-install`: a instalação é feita depois, na raiz, para manter um único lockfile.
- `--skip-tests`: sem Karma; a verificação é `ng build` + script de fumaça.

Depois de gerar:

1. Raiz `package.json`: `"workspaces": ["backend", "frontend"]`.
2. `frontend/package.json` — a seção `scripts` fica exatamente:

```json
"scripts": {
  "ng": "ng",
  "start": "ng serve",
  "dev": "ng serve",
  "check": "ng build",
  "build": "ng build"
}
```

   (remover `test` e `watch`; conferir que `"name"` é `"frontend"`).
3. Se existir `frontend/package-lock.json` ou `frontend/node_modules`, apagar.
4. `npm install` na raiz.

### D2. Arquivos do frontend

```
frontend/src/app/
├── api.service.ts       tipos + ApiService (único lugar com o endereço da API)
├── chart.ts             função pura que calcula os pontos do gráfico
├── labels.ts            rótulos em português (status, veredito) e formatação de números
├── app.component.ts     estado (signals), formulário, acompanhamento
├── app.component.html   template
├── app.component.css    estilos
└── app.config.ts        provideHttpClient()
```

O documento-fonte lista `api.service.ts`, `app.component.ts`, `app.component.css` e `app.config.ts`. Acrescentamos `app.component.html` (já gerado pelo CLI; template em arquivo próprio é mais fácil de editar), `chart.ts` e `labels.ts` (funções puras reutilizadas nas fases 4 a 6).

### D3. `app.config.ts`

```ts
import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';

export const appConfig: ApplicationConfig = {
  providers: [provideZoneChangeDetection({ eventCoalescing: true }), provideHttpClient()],
};
```

### D4. `api.service.ts`

```ts
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

const API_URL = 'http://localhost:3000/api';

export type RunStatus = 'queued' | 'running' | 'waiting_login' | 'done' | 'failed';

export interface LogEntry { at: string; level: 'info' | 'warn' | 'error'; message: string; }

export interface LoadSample {
  index: number;
  ttfbMs: number | null;
  fcpMs: number | null;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  heapMB: number | null;
  domNodes: number | null;
}
export type LoadMedian = Omit<LoadSample, 'index'>;
export interface LoadResult { samples: LoadSample[]; median: LoadMedian | null; }

export interface LeakSample { iteration: number; heapMB: number; }
export interface LeakResult {
  actionSelector: string;
  samples: LeakSample[];
  slopeMBPerIteration: number | null;
  thresholdMB: number;
  verdict: 'suspect' | 'ok' | null;
}

export interface RunResults { load?: LoadResult; leak?: LeakResult; }

export interface Run {
  id: string;
  createdAt: string;
  url: string;
  requireLogin: boolean;
  scenarios: string[];
  config: Record<string, unknown>;
  status: RunStatus;
  error: string | null;
  logs: LogEntry[];
  results: RunResults;
}

export interface RunSummary {
  id: string; url: string; status: RunStatus; createdAt: string; scenarios: string[];
}

export interface CreateRunRequest {
  url: string;
  requireLogin: boolean;
  scenarios: string[];
  loadRepeats?: number;
  leakIterations?: number;
  actionSelector?: string;
  leakThresholdMB?: number;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  listRuns(): Observable<RunSummary[]> { return this.http.get<RunSummary[]>(`${API_URL}/runs`); }
  getRun(id: string): Observable<Run> { return this.http.get<Run>(`${API_URL}/runs/${id}`); }
  createRun(body: CreateRunRequest): Observable<Run> { return this.http.post<Run>(`${API_URL}/runs`, body); }
  continueRun(id: string): Observable<void> { return this.http.post<void>(`${API_URL}/runs/${id}/continue`, null); }
}
```

### D5. `chart.ts` e `labels.ts`

```ts
// chart.ts — devolve o atributo `points` de um <polyline>.
// O menor valor fica na base e o maior no topo. Com menos de 2 valores devolve ''.
export function chartPoints(values: number[], width = 600, height = 200, pad = 24): string {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1; // evita divisão por zero quando todos os valores são iguais
  return values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (width - 2 * pad);
      const y = height - pad - ((v - min) / span) * (height - 2 * pad);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
```

```ts
// labels.ts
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
```

### D6. `app.component.ts`

```ts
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
```

Pontos de atenção:
- `takeWhile(pred, true)`: o segundo argumento `true` faz o último valor (o de status final) também ser emitido, para o painel mostrar o resultado final.
- `track` cancela o acompanhamento anterior antes de iniciar outro; `open` de uma execução já terminada emite uma vez e completa.
- `FINAL_STATUSES` e `STATUS_LABELS` serão ampliados na fase 4 (`cancelled`).
- Não validar no cliente: a API é a fonte da verdade; a tela só mostra o `error` devolvido.

### D7. `app.component.html`

Use a sintaxe `@if`/`@for`. Os atributos `data-testid` são contratos (o script de fumaça e as fases seguintes dependem deles).

```html
<main class="page">
  <h1>Sondagem</h1>

  <section class="card">
    <h2>Nova verificação</h2>
    <form (ngSubmit)="submit()">
      <label>URL
        <input data-testid="url" name="url" type="url" [(ngModel)]="form.url" placeholder="https://exemplo.com" required>
      </label>
      <label class="check">
        <input data-testid="require-login" name="requireLogin" type="checkbox" [(ngModel)]="form.requireLogin"> Exige login
      </label>

      <fieldset>
        <legend>Testes</legend>
        <label class="check">
          <input data-testid="scenario-load" name="load" type="checkbox" [(ngModel)]="form.load"> Carregamento
        </label>
        @if (form.load) {
          <label>Repetições (1 a 10)
            <input data-testid="load-repeats" name="loadRepeats" type="number" min="1" max="10" [(ngModel)]="form.loadRepeats">
          </label>
        }
        <label class="check">
          <input data-testid="scenario-leak" name="leak" type="checkbox" [(ngModel)]="form.leak"> Vazamento de memória
        </label>
        @if (form.leak) {
          <label>Ações (3 a 50)
            <input data-testid="leak-iterations" name="leakIterations" type="number" min="3" max="50" [(ngModel)]="form.leakIterations">
          </label>
          <label>Seletor CSS da ação
            <input data-testid="action-selector" name="actionSelector" type="text" [(ngModel)]="form.actionSelector" placeholder="#abrir-modal">
          </label>
          <label>Limite (MB por ação)
            <input data-testid="leak-threshold" name="leakThresholdMB" type="number" step="0.01" min="0" [(ngModel)]="form.leakThresholdMB">
          </label>
        }
      </fieldset>

      <button data-testid="submit" type="submit" [disabled]="submitting()">Executar</button>
    </form>
    @if (error(); as message) {
      <p class="error" data-testid="error">{{ message }}</p>
    }
  </section>

  @if (current(); as run) {
    <section class="card" data-testid="panel">
      <h2>Execução</h2>
      <p class="url">{{ run.url }}</p>
      <span class="badge" [class]="'badge ' + run.status" data-testid="status">{{ statusLabels[run.status] }}</span>
      @if (run.status === 'failed' && run.error) {
        <p class="error" data-testid="run-error">{{ run.error }}</p>
      }
      @if (run.status === 'waiting_login') {
        <p>Faça login na janela do navegador que abriu e depois confirme.</p>
        <button data-testid="continue-login" type="button" (click)="continueLogin()">Já fiz login, continuar</button>
      }

      @if (run.results.load; as load) {
        <h3>Carregamento</h3>
        <table data-testid="load-table">
          <thead>
            <tr><th>#</th><th>TTFB (ms)</th><th>FCP (ms)</th><th>DOMContentLoaded (ms)</th><th>Load (ms)</th><th>Heap (MB)</th><th>Nós DOM</th></tr>
          </thead>
          <tbody>
            @for (s of load.samples; track s.index) {
              <tr data-testid="load-row">
                <td>{{ s.index }}</td><td>{{ fmt(s.ttfbMs) }}</td><td>{{ fmt(s.fcpMs) }}</td>
                <td>{{ fmt(s.domContentLoadedMs) }}</td><td>{{ fmt(s.loadMs) }}</td>
                <td>{{ fmt(s.heapMB, 3) }}</td><td>{{ fmt(s.domNodes, 0) }}</td>
              </tr>
            }
            @if (load.median; as m) {
              <tr class="median" data-testid="load-median">
                <td>Mediana</td><td>{{ fmt(m.ttfbMs) }}</td><td>{{ fmt(m.fcpMs) }}</td>
                <td>{{ fmt(m.domContentLoadedMs) }}</td><td>{{ fmt(m.loadMs) }}</td>
                <td>{{ fmt(m.heapMB, 3) }}</td><td>{{ fmt(m.domNodes, 0) }}</td>
              </tr>
            }
          </tbody>
        </table>
      }

      @if (run.results.leak; as leak) {
        <h3>Vazamento de memória</h3>
        <p>Ação: <code>{{ leak.actionSelector }}</code> · Limite: {{ fmt(leak.thresholdMB, 3) }} MB por ação ·
          Inclinação: <strong data-testid="leak-slope">{{ fmt(leak.slopeMBPerIteration, 4) }}</strong> MB por ação</p>
        @if (leak.verdict) {
          <p class="verdict" [class]="'verdict ' + leak.verdict" data-testid="leak-verdict">{{ verdictLabels[leak.verdict] }}</p>
        }
        @if (leakPoints()) {
          <svg class="chart" viewBox="0 0 600 200" role="img" aria-label="Heap por ação" data-testid="leak-chart">
            <polyline [attr.points]="leakPoints()" fill="none" stroke="currentColor" stroke-width="2" />
          </svg>
        }
        <table data-testid="leak-table">
          <thead><tr><th>Ação</th><th>Heap (MB)</th></tr></thead>
          <tbody>
            @for (s of leak.samples; track s.iteration) {
              <tr><td>{{ s.iteration }}</td><td>{{ fmt(s.heapMB, 3) }}</td></tr>
            }
          </tbody>
        </table>
      }

      <h3>Log</h3>
      <ul class="log" data-testid="log">
        @for (entry of run.logs; track $index) {
          <li [class]="entry.level"><time>{{ entry.at | date: 'HH:mm:ss' }}</time> {{ entry.message }}</li>
        }
      </ul>
    </section>
  }

  <section class="card">
    <h2>Histórico</h2>
    @if (history().length === 0) {
      <p data-testid="history-empty">Nenhuma execução ainda.</p>
    } @else {
      <ul class="history" data-testid="history">
        @for (item of history(); track item.id) {
          <li>
            <button type="button" class="link" data-testid="history-item" (click)="open(item.id)">
              <span class="badge" [class]="'badge ' + item.status">{{ statusLabels[item.status] }}</span>
              {{ item.url }} — {{ item.createdAt | date: 'dd/MM/yyyy HH:mm' }}
              @for (s of item.scenarios; track s) { <small>{{ scenarioLabels[s] || s }}</small> }
            </button>
          </li>
        }
      </ul>
    }
  </section>
</main>
```

Também: em `frontend/src/index.html`, trocar `<title>` para `Sondagem` e `<html lang="en">` para `<html lang="pt-BR">`.

### D8. `app.component.css` (diretrizes)

Estilo simples, sem biblioteca. Obrigatório:
- `.page`: largura máxima 960px, centralizada, `font-family: system-ui, sans-serif`.
- `.card`: borda 1px, raio 8px, padding 16px, margem inferior 16px.
- `label`: `display: block; margin: 8px 0`; inputs de texto com largura 100%.
- `.badge`: pílula (padding 2px 10px, raio 999px, fonte 12px). Cores de fundo: `.queued` cinza, `.running` azul, `.waiting_login` âmbar, `.done` verde, `.failed` vermelho; texto branco (âmbar com texto escuro).
- `.error`: texto vermelho escuro. `.verdict.suspect`: fundo vermelho claro; `.verdict.ok`: fundo verde claro.
- `table`: `border-collapse: collapse; width: 100%`; células com borda inferior e alinhamento à direita para números; `.median` em negrito.
- `.chart`: largura 100%, altura automática, borda 1px, cor da linha azul (`color: #1d4ed8`).
- `.log`: fonte monoespaçada 12px, altura máxima 240px com rolagem; `li.error` em vermelho.
- `.history` sem marcadores; `.link` botão sem borda, texto alinhado à esquerda, largura 100%, cursor pointer.

### D9. Script de fumaça — `scripts/ui-smoke.mjs` (raiz)

`playwright` é dependência do backend, mas o npm workspaces o instala no `node_modules` da raiz, então o script da raiz consegue importá-lo. Pré-condição: `npm run dev` rodando (API em 3000, interface em 4200).

Roteiro (encerrar com `process.exit(1)` e mensagem clara na primeira falha; `process.exit(0)` e `OK` no fim):

1. `chromium.launch()`; abrir `http://localhost:4200`.
2. Conferir que `[data-testid=submit]` existe.
3. Desmarcar `scenario-load` e clicar em `submit` → `[data-testid=error]` aparece com texto não vazio. Marcar `scenario-load` de novo.
4. Preencher `url` com `http://localhost:4200/`, `load-repeats` com `2`, clicar em `submit`.
5. Esperar (até 90 s) `[data-testid=status]` ter o texto `Concluída`.
6. Conferir: 2 elementos `[data-testid=load-row]`, 1 `[data-testid=load-median]`, pelo menos 1 `<li>` em `[data-testid=log]`, pelo menos 1 `[data-testid=history-item]`.
7. Clicar no primeiro `history-item` e conferir que `[data-testid=panel]` continua visível com status `Concluída`.

## Risks / Trade-offs

- [Angular CLI 18 pode recusar ou avisar em Node mais novo que 22 (a máquina usa Node 24)] → Se `ng new`/`ng build` terminar com erro de versão do Node, usar Node 22 LTS (`nvm install 22 && nvm use 22`) e repetir; se for só aviso, seguir. Não trocar a versão do Angular sem falar com o usuário.
- [Falha de rede numa consulta encerra o acompanhamento] → A tela mostra o erro; clicar na execução no histórico retoma. Aceito para ferramenta local.
- [Consulta a cada segundo traz a execução inteira] → Payload pequeno (dezenas de KB); simplicidade vence.
- [Endereço da API fixo no código] → Centralizado em `API_URL` de `api.service.ts`; trocar ali se a porta mudar.
- [Sem testes unitários de componente] → Coberto por `ng build` (tipos e template) e pelo script de fumaça.

## Migration Plan

Só acréscimos; a API não muda. Para desfazer: remover `frontend/`, `scripts/ui-smoke.mjs` e o workspace do `package.json` da raiz, e rodar `npm install`.
