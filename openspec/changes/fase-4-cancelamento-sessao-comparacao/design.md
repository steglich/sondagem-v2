# Design

## Context

Estado esperado ao começar: backend das fases 1–2 (`runner.js` com `executeRun`, `loginGate`, `continueRun`; cenários `load` e `leak`) e frontend da fase 3 (`AppComponent`, `ApiService`, `chart.ts`, `labels.ts`, `scripts/ui-smoke.mjs`). Confira com `npm test` e `npm run check` antes de alterar. Fonte: seção "Recursos planejados" do documento `openspec/Sondagem — documentação de construção.md`.

Esta fase mexe em backend **e** frontend. Faça na ordem: cancelamento → sessão expirada → comparação. Cada bloco termina com seus testes passando.

## Goals / Non-Goals

**Goals:**
- Um `AbortController` por execução, respeitado em todos os pontos de espera.
- Detecção de tela de login e reautenticação reaproveitando `loginGate`.
- Comparação como função pura (`compareRuns`) + rota + painel.
- Contrato de `ctx` ampliado de forma que os cenários das fases 5 e 6 ganhem cancelamento e reautenticação "de graça".

**Non-Goals:**
- Retomar uma execução cancelada.
- Comparar mais de duas execuções, ou execuções de URLs diferentes.
- Detectar expiração por outros sinais (código 401 em XHR, textos na página).
- Login automático com credenciais.

## Decisions

### D1. `backend/lib/abort.js` (novo)

```js
export class CancelledError extends Error {
  constructor() {
    super('Execução cancelada.');
    this.name = 'CancelledError';
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super('Sessão expirada.');
    this.name = 'SessionExpiredError';
  }
}

export function throwIfAborted(signal) {
  if (signal.aborted) throw new CancelledError();
}

// Espera `ms`; rejeita com CancelledError assim que o sinal for abortado.
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
```

### D2. Cancelamento em `backend/runner.js`

Estado novo e constantes:

```js
const ACTIVE = ['queued', 'running', 'waiting_login'];
const controllers = new Map(); // id -> AbortController (só existe enquanto a execução está ativa)
const MAX_REAUTH = 2;
```

Em `createRun`, antes de enfileirar: `controllers.set(run.id, new AbortController());`

```js
// Retorna 'not_found', 'not_active' ou 'ok'.
export function cancelRun(id) {
  const run = runs.get(id);
  if (!run) return 'not_found';
  if (!ACTIVE.includes(run.status)) return 'not_active';
  if (run.status === 'queued') {
    log(run, 'warn', 'Execução cancelada antes de começar.');
    setStatus(run, 'cancelled');
  }
  const controller = controllers.get(id);
  if (controller) controller.abort();
  return 'ok';
}
```

`executeRun` passa a ser (substituir a função inteira):

```js
async function executeRun(run) {
  const controller = controllers.get(run.id);
  const signal = controller.signal;
  if (run.status === 'cancelled') { // cancelada enquanto estava na fila
    controllers.delete(run.id);
    return;
  }
  let browser = null;
  let currentScenario = null;
  let reauthCount = 0;
  // Fechar o navegador faz qualquer operação do Playwright em andamento falhar na hora.
  const closeOnAbort = () => {
    if (browser) browser.close().catch(() => {});
  };
  signal.addEventListener('abort', closeOnAbort);
  try {
    setStatus(run, 'running');
    log(run, 'info', 'Execução iniciada.');
    if (run.requireLogin) await loginGate(run, signal);
    throwIfAborted(signal);
    const sessionFile = sessionPath(run.url);
    if (existsSync(sessionFile)) log(run, 'info', `Usando a sessão salva de ${new URL(run.url).host}.`);
    browser = await chromium.launch({ headless: process.env.SONDAGEM_HEADLESS !== 'false' });
    throwIfAborted(signal); // o cancelamento pode ter chegado durante o launch
    const ctx = {
      run,
      config: run.config,
      browser,
      signal,
      log: (level, message) => log(run, level, message),
      setResult: (id, value) => {
        run.results[id] = value;
        saveRun(run);
      },
      // Lê o arquivo de sessão a cada chamada: depois de uma reautenticação ele muda.
      newContext: (extra = {}) =>
        browser.newContext({ ...(existsSync(sessionFile) ? { storageState: sessionFile } : {}), ...extra }),
      checkpoint: () => throwIfAborted(signal),
      sleep: (ms) => sleep(ms, signal),
      checkSession: async (page) => {
        if (!run.requireLogin && !existsSync(sessionFile)) return; // execução sem sessão: não verifica
        if (await looksLikeLogin(page, run.config.loginUrlPattern)) throw new SessionExpiredError();
      },
      withReauth: async (fn) => {
        for (;;) {
          try {
            return await fn();
          } catch (err) {
            if (!(err instanceof SessionExpiredError) || signal.aborted) throw err;
            if (reauthCount >= MAX_REAUTH) {
              throw new Error(`Sessão expirada: o login foi refeito ${MAX_REAUTH} vezes e a página continua pedindo login.`);
            }
            reauthCount++;
            log(run, 'warn', 'Sessão expirada: é preciso fazer login de novo na janela que vai abrir.');
            try {
              await loginGate(run, signal);
            } catch (loginErr) {
              if (signal.aborted) throw loginErr;
              throw new Error(`Sessão expirada: ${loginErr.message}`);
            }
          }
        }
      },
    };
    for (const id of run.scenarios) {
      throwIfAborted(signal);
      currentScenario = id;
      log(run, 'info', `Teste "${id}" iniciado.`);
      await SCENARIOS[id].run(ctx);
      log(run, 'info', `Teste "${id}" concluído.`);
      currentScenario = null;
    }
    setStatus(run, 'done');
    log(run, 'info', 'Execução concluída.');
  } catch (err) {
    if (signal.aborted) {
      // Qualquer erro depois do abort (inclusive "browser closed") é tratado como cancelamento.
      if (currentScenario && run.results[currentScenario]) run.results[currentScenario].partial = true;
      log(run, 'warn', 'Execução cancelada.');
      setStatus(run, 'cancelled');
    } else {
      run.error = err && err.message ? err.message : String(err);
      log(run, 'error', `Falha: ${run.error}`);
      setStatus(run, 'failed');
    }
  } finally {
    signal.removeEventListener('abort', closeOnAbort);
    controllers.delete(run.id);
    if (browser) await browser.close().catch(() => {});
  }
}
```

Imports novos em `runner.js`: `CancelledError, SessionExpiredError, throwIfAborted, sleep` de `./lib/abort.js`; `looksLikeLogin` de `./lib/session-check.js`.

`loginGate` passa a receber o sinal — `async function loginGate(run, signal)` — com estas mudanças:
1. Primeira linha: `throwIfAborted(signal);`
2. Logo depois de `chromium.launch`: `const closeLogin = () => browser.close().catch(() => {}); signal.addEventListener('abort', closeLogin);`
3. Dentro da promessa `confirmed`: `signal.addEventListener('abort', () => reject(new CancelledError()), { once: true });`
4. No `finally`: `signal.removeEventListener('abort', closeLogin);` (antes do `browser.close()`).

Como `storageState` só roda depois da confirmação, cancelar durante o login nunca toca na sessão anterior.

Por que fechar o navegador no abort: `page.goto`, `page.click` etc. não aceitam `AbortSignal`; fechar o navegador é a única forma de interrompê-los na hora. O `catch` olha `signal.aborted` **antes** de tudo, então o erro "Target closed" vira `cancelled`, não `failed`. Alternativa descartada: só checar o sinal entre passos — um `goto` travado seguraria o cancelamento por até 60 s.

### D3. Cenários respeitando o cancelamento

`scenarios/load.js` — dentro do `for` de `run`:

```js
ctx.checkpoint();
const sample = await ctx.withReauth(() => measureOnce(ctx, i));
```

e em `measureOnce`, logo depois do `page.goto(...)`: `await ctx.checkSession(page);`

`scenarios/leak.js` — reorganizar `run` assim:

```js
async run(ctx) {
  const { leakIterations, actionSelector, leakThresholdMB } = ctx.config;
  await ctx.withReauth(async () => {
    // Recomeça do zero a cada tentativa: depois de um novo login o heap é outro.
    const result = { actionSelector, samples: [], slopeMBPerIteration: null, thresholdMB: leakThresholdMB, verdict: null };
    const context = await ctx.newContext();
    try {
      // ... page, cdp, enable, goto (igual à fase 2) ...
      await ctx.checkSession(page);
      await ctx.sleep(1000);
      for (let i = 1; i <= leakIterations; i++) {
        ctx.checkpoint();
        // ... click com try/catch (igual à fase 2). ATENÇÃO: dentro do catch do click,
        //     se ctx.signal.aborted, relançar o erro original em vez da mensagem de seletor ...
        await ctx.sleep(800);              // era page.waitForTimeout(800)
        await ctx.checkSession(page);      // a ação pode ter levado à tela de login
        // ... collectGarbage, amostra, inclinação, setResult, log (igual à fase 2) ...
      }
      result.verdict = result.slopeMBPerIteration > leakThresholdMB ? 'suspect' : 'ok';
      ctx.setResult('leak', result);
    } finally {
      await context.close().catch(() => {});
    }
  });
}
```

Regra geral para cenários (vale para as fases 5 e 6): usar `ctx.sleep` em vez de `page.waitForTimeout` para esperas fixas; chamar `ctx.checkpoint()` no início de cada iteração; chamar `ctx.checkSession(page)` depois de cada `goto`; envolver a unidade repetível em `ctx.withReauth`; usar `.catch(() => {})` no `context.close()` do `finally`.

### D4. Detecção de tela de login — `backend/lib/session-check.js` (novo)

```js
// true quando a página parece ser a tela de login.
export async function looksLikeLogin(page, loginUrlPattern) {
  if (loginUrlPattern && page.url().toLowerCase().includes(loginUrlPattern.toLowerCase())) return true;
  const visiblePasswords = await page.locator('input[type=password]:visible').count();
  return visiblePasswords > 0;
}
```

- O padrão é comparado por **substring**, sem regex: mais simples e sem risco de expressão inválida vinda do formulário.
- A verificação só vale para execuções com sessão (`requireLogin` ou arquivo de sessão do host). Motivo: uma página pública que tem campo de senha (a própria tela de login de um site, medida de propósito) não pode disparar reautenticação. Decisão não escrita no documento-fonte; registrada na spec.

Validação do campo novo, em `lib/validation.js`, depois da verificação de `requireLogin` e antes do laço dos cenários:

```js
const pattern = textField(body.loginUrlPattern, { label: 'O padrão de URL de login', maxLength: 200 });
if (pattern.error) return fail(pattern.error);
// ...e depois do laço dos cenários:
config.loginUrlPattern = pattern.value; // texto ou null
```

(importar `textField` de `./fields.js`).

### D5. Rotas novas em `backend/server.js`

`compare` precisa ser registrada **antes** de `GET /api/runs/:id`, senão o Express trata "compare" como um id.

```js
app.get('/api/runs/compare', (req, res) => {
  const { a, b } = req.query;
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return res.status(400).json({ error: 'Informe os parâmetros a e b.' });
  }
  if (a === b) return res.status(400).json({ error: 'Escolha duas execuções diferentes.' });
  const runA = runner.getRun(a);
  const runB = runner.getRun(b);
  if (!runA || !runB) return res.status(404).json({ error: 'Execução não encontrada.' });
  if (runA.status !== 'done' || runB.status !== 'done') {
    return res.status(409).json({ error: 'Só é possível comparar execuções concluídas.' });
  }
  if (runA.url !== runB.url) {
    return res.status(400).json({ error: 'As execuções são de URLs diferentes.' });
  }
  res.json(compareRuns(runA, runB));
});

app.post('/api/runs/:id/cancel', (req, res) => {
  const outcome = runner.cancelRun(req.params.id);
  if (outcome === 'not_found') return res.status(404).json({ error: 'Execução não encontrada.' });
  if (outcome === 'not_active') return res.status(409).json({ error: 'A execução já terminou.' });
  res.status(202).json(runner.getRun(req.params.id));
});
```

### D6. `backend/lib/compare.js` (novo, função pura)

```js
import { round } from './stats.js';

const LOAD_METRICS = ['ttfbMs', 'fcpMs', 'domContentLoadedMs', 'loadMs', 'heapMB', 'domNodes'];
const CONFIG_LABELS = {
  loadRepeats: 'repetições do carregamento',
  leakIterations: 'ações do vazamento',
  actionSelector: 'seletor da ação',
  leakThresholdMB: 'limite (MB por ação)',
};

export function compareRuns(a, b) {
  const warnings = [];
  if (a.scenarios.join(',') !== b.scenarios.join(',')) {
    warnings.push(`Os testes escolhidos são diferentes (A: ${a.scenarios.join(', ')}; B: ${b.scenarios.join(', ')}).`);
  }
  for (const [key, label] of Object.entries(CONFIG_LABELS)) {
    const va = a.config[key];
    const vb = b.config[key];
    if (va !== undefined && vb !== undefined && va !== vb) {
      warnings.push(`Configuração diferente: ${label} (A: ${va}; B: ${vb}).`);
    }
  }

  let load = null;
  const ma = a.results.load && a.results.load.median;
  const mb = b.results.load && b.results.load.median;
  if (ma && mb) {
    load = {};
    for (const key of LOAD_METRICS) {
      const va = ma[key];
      const vb = mb[key];
      const ok = typeof va === 'number' && typeof vb === 'number' && va !== 0;
      load[key] = { a: va ?? null, b: vb ?? null, deltaPct: ok ? round(((vb - va) / va) * 100, 1) : null };
    }
  }

  let leak = null;
  const la = a.results.leak;
  const lb = b.results.leak;
  if (la && lb && typeof la.slopeMBPerIteration === 'number' && typeof lb.slopeMBPerIteration === 'number') {
    leak = {
      slopeA: la.slopeMBPerIteration,
      slopeB: lb.slopeMBPerIteration,
      slopeDeltaMBPerIteration: round(lb.slopeMBPerIteration - la.slopeMBPerIteration, 4),
      verdictA: la.verdict,
      verdictB: lb.verdict,
    };
  }

  return { a, b, diff: { load, leak }, warnings };
}
```

Uma diferença de configuração só gera aviso quando **as duas** execuções têm o parâmetro (se só uma rodou vazamento, o aviso de "testes diferentes" já cobre).

### D7. Frontend

`api.service.ts`:
- `RunStatus` ganha `'cancelled'`.
- `LoadResult` e `LeakResult` ganham `partial?: boolean`.
- `CreateRunRequest` ganha `loginUrlPattern?: string`.
- Tipos e métodos novos:

```ts
export interface MetricDiff { a: number | null; b: number | null; deltaPct: number | null; }
export interface Comparison {
  a: Run;
  b: Run;
  diff: {
    load: Record<string, MetricDiff> | null;
    leak: { slopeA: number; slopeB: number; slopeDeltaMBPerIteration: number; verdictA: string | null; verdictB: string | null } | null;
  };
  warnings: string[];
}

cancelRun(id: string): Observable<Run> { return this.http.post<Run>(`${API_URL}/runs/${id}/cancel`, null); }
compareRuns(a: string, b: string): Observable<Comparison> {
  return this.http.get<Comparison>(`${API_URL}/runs/compare`, { params: { a, b } });
}
```

`labels.ts`: `STATUS_LABELS.cancelled = 'Cancelada'`; novo `export const LOAD_METRIC_LABELS: Record<string, string> = { ttfbMs: 'TTFB (ms)', fcpMs: 'FCP (ms)', domContentLoadedMs: 'DOMContentLoaded (ms)', loadMs: 'Load (ms)', heapMB: 'Heap (MB)', domNodes: 'Nós DOM' };` e `export const LOAD_METRIC_KEYS = Object.keys(LOAD_METRIC_LABELS);`

`chart.ts`: `chartPoints` ganha dois parâmetros opcionais no fim — `min?: number, max?: number`. Quando informados, substituem o `Math.min/Math.max` calculados (escala comum para sobrepor dois gráficos). O comportamento sem eles não muda.

`app.component.ts`:
- `FINAL_STATUSES = ['done', 'failed', 'cancelled']`; `ACTIVE_STATUSES = ['queued', 'running', 'waiting_login']` exposto como `isActive(status)`.
- `form.loginUrlPattern = ''`; em `submit()`, `if (this.form.loginUrlPattern.trim()) body.loginUrlPattern = this.form.loginUrlPattern.trim();`
- `cancel()`: chama `api.cancelRun(current.id)`; no `next`, `this.current.set(run)`; erros via `this.error.set(...)`. O acompanhamento continua e para sozinho ao ver `cancelled`.
- Seleção para comparar: `selected = signal<string[]>([])`; `toggleSelected(id)` acrescenta/retira, mantendo no máximo 2 (ao marcar a 3ª, descarta a mais antiga da seleção); `comparison = signal<Comparison | null>(null)`.
- `compare()`: pega os 2 ids, ordena pelo `createdAt` do histórico (mais antiga = A), chama `api.compareRuns(a, b)` e guarda em `comparison`; erro → `error.set(...)`.
- `comparePoints = computed(...)`: se `comparison()` tem `results.leak` nas duas execuções, calcula `min`/`max` sobre **todas** as amostras de heap de A e B e devolve `{ a: chartPoints(valoresA, 600, 200, 24, min, max), b: chartPoints(valoresB, 600, 200, 24, min, max) }`; senão `null`.
- `fmtPct(v)`: `'—'` se `null`; senão sinal explícito e `%` (ex.: `+20%`, `-20%`).

`app.component.html` (novos `data-testid`, que são contratos):

| Elemento | `data-testid` | Regra |
| --- | --- | --- |
| Campo "Padrão de URL de login (opcional)", `placeholder="/login"`, logo abaixo de "Exige login" | `login-url-pattern` | sempre visível |
| Botão "Cancelar" no painel | `cancel` | `@if (isActive(run.status))` |
| Texto "Resultado parcial" junto ao título do teste | `partial-load`, `partial-leak` | `@if (load.partial)` / `@if (leak.partial)` |
| Caixa de seleção em cada item do histórico | `compare-check` | só para itens com status `done`; fora do botão que abre a execução |
| Botão "Comparar" acima da lista | `compare` | `[disabled]="selected().length !== 2"` |
| Seção do painel de comparação | `compare-panel` | `@if (comparison(); as cmp)`; botão "Fechar" limpa `comparison` |
| Cada aviso | `compare-warning` | `@for (w of cmp.warnings; track w)`, classe `warning` |
| Tabela de carregamento: colunas Métrica, A, B, Variação | `compare-load` | `@if (cmp.diff.load; as load)`, uma linha por `LOAD_METRIC_KEYS` |
| Bloco do vazamento: inclinação A, inclinação B, diferença, vereditos | `compare-leak` | `@if (cmp.diff.leak; as leak)` |
| SVG com duas `polyline` (A em cinza `#6b7280`, B em azul `#1d4ed8`) e legenda "A (antes)" / "B (depois)" | `compare-chart` | `@if (comparePoints(); as pts)` |

O cabeçalho do painel de comparação mostra a URL e as datas de A e de B.

CSS: `.badge.cancelled` cinza escuro; `.warning` fundo âmbar claro com borda; `.partial` texto âmbar em itálico.

### D8. Testes

Fixture — acrescentar em `fixture-server.js`:

| Rota / campo | Comportamento |
| --- | --- |
| `/lento` | Responde o mesmo HTML de `/` depois de 500 ms |
| `state` (objeto exposto no retorno) | `{ validToken: '1' }` |
| `/painel` | Se o cookie contém `sess=<state.validToken>`: HTML `<h1 id="logado">Painel</h1><button id="acao">Ação</button>` e conta `hits['/painel#logado']`. Senão: `302` para `/entrar` |
| `/entrar` | HTML `<h1>Entrar</h1><input type="password">` com script `document.cookie = 'sess=<state.validToken>; path=/';` (o valor é escrito pelo servidor no momento da resposta) |

`backend/tests/cancel.test.js` (definir `SONDAGEM_LOGIN_HEADLESS=true`):

| Caso | Esperado |
| --- | --- |
| `sleep(50, signal)` sem abort | resolve |
| `sleep(5000, signal)` com abort após 20 ms | rejeita com `CancelledError` em menos de 1 s |
| `cancel` de id inexistente | 404 |
| Execução `/lento` com `loadRepeats: 10`; esperar 1ª amostra; `cancel` | 202; status final `cancelled`; `error === null`; `1 <= samples.length < 10`; `results.load.partial === true`; log contém "Execução cancelada." |
| `cancel` de novo na mesma execução | 409 |
| Duas execuções em `/lento`; cancelar a 2ª enquanto `queued` | 2ª fica `cancelled` na hora e seu log não contém "Execução iniciada."; a 1ª termina `done` |
| Com sessão já salva (rodar antes um login completo em `/painel`): nova execução com `requireLogin: true`; esperar `waiting_login`; `cancel` | status `cancelled`; conteúdo do arquivo de sessão idêntico ao de antes |

`backend/tests/session-expiry.test.js` (definir `SONDAGEM_LOGIN_HEADLESS=true`):

| Caso | Passos | Esperado |
| --- | --- | --- |
| Preparação | Execução com `requireLogin: true` em `/painel`; confirmar | `done`; sessão salva |
| Expira com padrão | `fixture.state.validToken = '2'`; execução `{ url: /painel, scenarios: ['load'], loadRepeats: 2, loginUrlPattern: '/entrar' }`; esperar `waiting_login`; `continue` | `done`; 2 amostras; log tem entrada `warn` com "Sessão expirada" |
| Expira sem padrão | `validToken = '3'`; mesma execução sem `loginUrlPattern` | passa por `waiting_login` (detectado pelo campo de senha); após `continue`, `done` |
| Reautenticação falha | `validToken = '4'`; `SONDAGEM_LOGIN_TIMEOUT_MS = '500'`; execução sem confirmar | `failed`; `error` começa com `Sessão expirada` |
| Vazamento recomeça | `validToken = '5'`; execução `leak` em `/painel`, seletor `#acao`, 3 ações; `continue` quando pedir | `done`; exatamente 3 amostras |
| Página pública com senha | Segundo servidor fixture (outra porta, sem sessão salva); execução `load` em `/entrar` | `done` sem passar por `waiting_login` |
| `loginUrlPattern: 123` | `POST` | 400 |

`backend/tests/compare.test.js`:

| Caso | Esperado |
| --- | --- |
| `compareRuns` com medianas `loadMs` 1000 e 1200 | `deltaPct === 20` |
| 1000 e 800 | `-20` |
| A com `loadMs` 0 | `deltaPct === null` |
| Inclinações 0.02 e 0.35 | `slopeDeltaMBPerIteration === 0.33` |
| Mesma configuração | `warnings.length === 0` |
| `leakThresholdMB` 0.1 vs 0.5 | 1 aviso contendo "limite" |
| Só A tem `load` | `diff.load === null` e aviso de testes diferentes |
| Rota: sem `b` → 400; `a === b` → 400; id inexistente → 404; uma `failed` → 409; URLs diferentes → 400; duas `done` da mesma URL → 200 com `a`, `b`, `diff`, `warnings` | conforme |

`scripts/ui-smoke.mjs` — acrescentar ao final do roteiro:
8. Criar execução com `load-repeats` 10; quando o status for `Executando`, clicar em `[data-testid=cancel]`; esperar o status `Cancelada`; conferir que `cancel` sumiu.
9. Criar mais uma execução de 2 repetições na mesma URL e esperar `Concluída`. Marcar os dois primeiros `[data-testid=compare-check]`; clicar em `[data-testid=compare]`; conferir que `[data-testid=compare-panel]` e `[data-testid=compare-load]` aparecem e que não há `[data-testid=compare-warning]`.

## Risks / Trade-offs

- [Fechar o navegador no abort gera erros "Target closed" em vários pontos] → Um único `catch` em `executeRun` decide por `signal.aborted`; cenários não precisam tratar.
- [Falso positivo: página logada que mostra campo de senha (ex.: tela "alterar senha")] → Informar `loginUrlPattern` não elimina a verificação do campo de senha; limite de 2 reautenticações evita laço infinito e a mensagem de erro explica. Aceito; rever se aparecer na prática.
- [Falso negativo: aplicação mostra login em modal sem campo `type=password` visível] → Limitação documentada; usuário marca "exige login" manualmente.
- [Reautenticar no meio do vazamento joga fora as amostras] → Intencional: heap de sessões diferentes não é comparável.
- [Comparar execuções com configuração diferente pode enganar] → A comparação continua (como pede o documento-fonte), mas com aviso explícito.
- [Cancelamento durante `chromium.launch`] → `throwIfAborted` logo após o launch e `browser.close()` no `finally`.

## Migration Plan

Só acréscimos. Execuções antigas não têm `config.loginUrlPattern` nem `partial`: `compareRuns` e o frontend tratam ausência como "não informado". Para desfazer: remover as duas rotas e voltar `executeRun` à versão da fase 2.
