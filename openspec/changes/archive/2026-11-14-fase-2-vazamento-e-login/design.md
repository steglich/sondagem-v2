# Design

## Context

Estado esperado ao começar (entregue pela fase 1): `backend/server.js`, `backend/runner.js`, `backend/lib/{paths,stats,fields,validation}.js`, `backend/scenarios/{index,load}.js`, testes em `backend/tests/`. Confira que `npm test` passa **antes** de alterar qualquer coisa. Fonte: seções "Login sob demanda" e "Vazamento de memória" do documento `openspec/Sondagem — documentação de construção.md`.

O contrato de cenário (`id`, `validate`, `run(ctx)`) e o objeto `ctx` estão descritos no design da fase 1 (D7); esta fase os reutiliza sem mudar.

## Goals / Non-Goals

**Goals:**
- Cenário `leak` registrado depois de `load`, com validação própria.
- Login manual em janela visível, confirmado por `POST /api/runs/:id/continue`.
- Sessão por host salva em disco e reaplicada em todo contexto criado por `ctx.newContext()`.
- Testes automatizados para vazamento (página que vaza / que não vaza) e para o fluxo de login.

**Non-Goals:**
- Detectar sozinho que a sessão expirou (fase 4). Nesta fase, se a sessão expirou, a execução mede a tela de login e o usuário deve marcar "exige login" de novo.
- Cancelar a espera do login pela API (fase 4).
- Qualquer tela (fase 3).

## Decisions

### D1. Arquivos tocados

| Arquivo | Ação |
| --- | --- |
| `backend/lib/stats.js` | acrescentar `linearSlope` |
| `backend/lib/fields.js` | acrescentar `numberField` e `textField` |
| `backend/lib/sessions.js` | **novo** — caminho do arquivo de sessão |
| `backend/scenarios/leak.js` | **novo** |
| `backend/scenarios/index.js` | registrar `leak` |
| `backend/runner.js` | `loginGate`, `continueRun`, sessão em `newContext`, status `waiting_login` |
| `backend/server.js` | rota `continue` |
| `backend/tests/helpers/fixture-server.js` | rotas `/leak`, `/no-leak`, `/app` |
| `backend/tests/leak.test.js`, `backend/tests/login.test.js` | **novos** |

### D2. Acréscimos em `lib/stats.js` e `lib/fields.js`

```js
// stats.js — points: [{ x, y }]. Retorna a inclinação por mínimos quadrados, ou null com menos de 2 pontos.
export function linearSlope(points) {
  const n = points.length;
  if (n < 2) return null;
  const meanX = points.reduce((s, p) => s + p.x, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - meanX) * (p.y - meanY);
    den += (p.x - meanX) ** 2;
  }
  return den === 0 ? null : num / den;
}
```

```js
// fields.js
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
```

### D3. `backend/scenarios/leak.js`

Campos validados (mensagens são contratos):

| Campo | Regra | Padrão | Chamada |
| --- | --- | --- | --- |
| `leakIterations` | inteiro 3–50 | 10 | `intField(body.leakIterations, { label: 'Ações do vazamento', min: 3, max: 50, def: 10 })` |
| `actionSelector` | texto obrigatório | — | `textField(body.actionSelector, { label: 'o seletor da ação do teste de vazamento', required: true })` |
| `leakThresholdMB` | número > 0 e ≤ 1000 | 0.1 | `numberField(body.leakThresholdMB, { label: 'Limite (MB por ação)', minExclusive: 0, max: 1000, def: 0.1 })` |

`validate` devolve `{ config: { leakIterations, actionSelector, leakThresholdMB } }`.

Formato de `results.leak`:

```json
{
  "actionSelector": "#abrir",
  "samples": [{ "iteration": 1, "heapMB": 5.102 }],
  "slopeMBPerIteration": 0.0091,
  "thresholdMB": 0.1,
  "verdict": "ok"
}
```

Durante o teste: `slopeMBPerIteration` é `null` até haver 2 amostras; `verdict` é `null` até a última ação. Arredondar `heapMB` com 3 casas e a inclinação com 4.

Algoritmo de `run(ctx)` (siga a ordem exata):

```js
import { intField, numberField, textField } from '../lib/fields.js';
import { linearSlope, round } from '../lib/stats.js';

async function readHeapMB(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const found = metrics.find((m) => m.name === 'JSHeapUsedSize');
  return round(found.value / 1048576, 3);
}

export default {
  id: 'leak',
  validate(body) { /* tabela acima; devolve o primeiro erro encontrado, na ordem da tabela */ },
  async run(ctx) {
    const { leakIterations, actionSelector, leakThresholdMB } = ctx.config;
    const result = {
      actionSelector, samples: [], slopeMBPerIteration: null, thresholdMB: leakThresholdMB, verdict: null,
    };
    const context = await ctx.newContext();
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      await cdp.send('HeapProfiler.enable');
      await page.goto(ctx.run.url, { waitUntil: 'load', timeout: 60000 }); // única navegação do teste
      await page.waitForTimeout(1000);
      for (let i = 1; i <= leakIterations; i++) {
        try {
          await page.click(actionSelector, { timeout: 10000 });
        } catch {
          throw new Error(`Não foi possível clicar em "${actionSelector}" na ação ${i}: elemento não encontrado ou não clicável.`);
        }
        await page.waitForTimeout(800);
        await cdp.send('HeapProfiler.collectGarbage');
        result.samples.push({ iteration: i, heapMB: await readHeapMB(cdp) });
        result.slopeMBPerIteration = round(
          linearSlope(result.samples.map((s) => ({ x: s.iteration, y: s.heapMB }))), 4);
        ctx.setResult('leak', result);
        ctx.log('info', `Vazamento ${i}/${leakIterations}: heap ${result.samples[i - 1].heapMB} MB.`);
      }
      result.verdict = result.slopeMBPerIteration > leakThresholdMB ? 'suspect' : 'ok';
      ctx.setResult('leak', result);
    } finally {
      await context.close();
    }
  },
};
```

Por que assim:
- **Sem recarregar**: recarregar descarta o heap e esconde o vazamento.
- **`HeapProfiler.collectGarbage` antes de ler**: sobra só a memória realmente retida.
- **Regressão linear** em vez de "último menos primeiro": menos sensível a uma amostra ruidosa.
- **`round(null)` devolve `null`** (fase 1), então a inclinação com 1 amostra fica `null` sem tratamento extra.

`backend/scenarios/index.js` passa a ser:

```js
import load from './load.js';
import leak from './leak.js';

export const SCENARIOS = { load, leak };
```

### D4. Arquivo de sessão — `backend/lib/sessions.js`

```js
import { join } from 'node:path';
import { dataDir } from './paths.js';

// Um arquivo por host (com porta, se houver). Ex.: app.exemplo.com.json, localhost_4300.json
export function sessionPath(url) {
  const host = new URL(url).host.replace(/[^a-zA-Z0-9.-]/g, '_');
  return join(dataDir(), 'sessions', `${host}.json`);
}
```

### D5. Mudanças em `backend/runner.js`

1. Imports novos: `existsSync` (de `node:fs`), `dirname` (de `node:path`), `sessionPath` (de `./lib/sessions.js`).
2. `const ACTIVE = ['queued', 'running', 'waiting_login'];`
3. Estado e funções novas:

```js
const pendingLogins = new Map(); // id da execução -> { resolve }

// Retorna 'not_found', 'not_waiting' ou 'ok'.
export function continueRun(id) {
  if (!runs.has(id)) return 'not_found';
  const pending = pendingLogins.get(id);
  if (!pending) return 'not_waiting';
  pending.resolve();
  return 'ok';
}

async function loginGate(run) {
  // SONDAGEM_LOGIN_HEADLESS=true existe SÓ para os testes automatizados.
  const headless = process.env.SONDAGEM_LOGIN_HEADLESS === 'true';
  const timeoutMs = Number(process.env.SONDAGEM_LOGIN_TIMEOUT_MS) || 10 * 60 * 1000;
  const browser = await chromium.launch({ headless });
  let timer = null;
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(run.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const confirmed = new Promise((resolve, reject) => {
      const closed = () => reject(new Error('A janela de login foi fechada antes da confirmação.'));
      pendingLogins.set(run.id, { resolve });
      page.once('close', closed);
      browser.once('disconnected', closed);
      timer = setTimeout(() => reject(new Error('Tempo de login esgotado.')), timeoutMs);
    });
    setStatus(run, 'waiting_login');
    log(run, 'info', 'Aguardando login: entre na janela aberta e depois confirme para continuar.');
    await confirmed;
    const file = sessionPath(run.url);
    mkdirSync(dirname(file), { recursive: true });
    await context.storageState({ path: `${file}.tmp` });
    renameSync(`${file}.tmp`, file); // só substitui a sessão antiga depois de gravar a nova inteira
    log(run, 'info', `Sessão salva para ${new URL(run.url).host}.`);
    setStatus(run, 'running');
  } finally {
    clearTimeout(timer);
    pendingLogins.delete(run.id);
    await browser.close().catch(() => {});
  }
}
```

4. Em `executeRun`, logo depois de `log(run, 'info', 'Execução iniciada.')` e **antes** de `chromium.launch` do navegador de testes:

```js
if (run.requireLogin) await loginGate(run);
```

5. `ctx.newContext` passa a aplicar a sessão:

```js
const sessionFile = sessionPath(run.url);
const hasSession = existsSync(sessionFile);
if (hasSession) log(run, 'info', `Usando a sessão salva de ${new URL(run.url).host}.`);
// ...
newContext: (extra = {}) =>
  browser.newContext({ ...(hasSession ? { storageState: sessionFile } : {}), ...extra }),
```

Pontos de atenção:
- `pendingLogins.set` acontece **antes** de `setStatus('waiting_login')`: quando o cliente vê `waiting_login`, o `continue` já funciona.
- Fechar a janela ou esgotar o tempo rejeita a promessa → cai no `catch` de `executeRun` → `failed`. O arquivo de sessão antigo não é tocado porque `storageState` só roda depois da confirmação.
- No `finally`, `browser.close()` dispara `close`/`disconnected`, mas a promessa já foi resolvida; a rejeição tardia é ignorada.
- A sessão guarda cookies e `localStorage` (formato `storageState` do Playwright). Aplicá-la a um contexto novo **não** traz cache HTTP: o carregamento continua "a frio".
- Nenhuma credencial passa pelo código: não há campos de usuário/senha em lugar nenhum, e os logs só citam o host.

### D6. Rota em `backend/server.js`

Acrescentar **antes** do bloco `app.use('/api', …)` de 404:

```js
app.post('/api/runs/:id/continue', (req, res) => {
  const outcome = runner.continueRun(req.params.id);
  if (outcome === 'not_found') return res.status(404).json({ error: 'Execução não encontrada.' });
  if (outcome === 'not_waiting') {
    return res.status(409).json({ error: 'A execução não está aguardando login.' });
  }
  res.status(204).end();
});
```

### D7. Páginas de teste (fixture) e testes

Acrescentar em `backend/tests/helpers/fixture-server.js` (dentro do `createServer`, antes do 404):

| Rota | Conteúdo |
| --- | --- |
| `/leak` | HTML com `<button id="acao">` e script: `window.__leak = []; document.getElementById('acao').onclick = () => window.__leak.push(new Array(256 * 1024).fill(1));` (retém ~1 MB por clique) |
| `/no-leak` | HTML com `<button id="acao">` e script: `document.getElementById('acao').onclick = () => { const a = new Array(256 * 1024).fill(1); a.length = 0; };` |
| `/app` | Se o cabeçalho `cookie` contém `sess=1`: HTML `<h1 id="logado">Área logada</h1>` e conta em `hits['/app#logado']`. Senão: HTML `<h1>Login</h1><input type="password">` com script `document.cookie = 'sess=1; path=/';` (simula o usuário fazendo login) e conta em `hits['/app#anonimo']` |

O servidor fixture também deve expor `baseUrl` (sem a barra final) para montar `baseUrl + '/leak'`.

`backend/tests/leak.test.js` (mesmo padrão de cabeçalho do `api.test.js`):

| Caso | Esperado |
| --- | --- |
| `linearSlope` com y = 10..15 para x = 1..6 | 1 |
| `linearSlope` com y constante | 0 |
| `linearSlope` com 1 ponto | `null` |
| `POST` `scenarios:["leak"]` sem `actionSelector` | 400 |
| `leakIterations` 2, 51, 4.5 | 400 |
| `leakThresholdMB` 0, -1, `"x"` | 400 |
| `scenarios:["load"]` sem `actionSelector` | 201 |
| `/leak`, 6 ações, seletor `#acao` | `done`, 6 amostras, `slopeMBPerIteration > 0.5`, `verdict === 'suspect'`, `hits['/leak'] === 1` |
| `/no-leak`, 6 ações | `done`, `verdict === 'ok'` |
| `/leak` com seletor `#nao-existe` | `failed`, `error` contém `#nao-existe` |

`backend/tests/login.test.js` — no topo, **antes** dos imports dinâmicos: `process.env.SONDAGEM_LOGIN_HEADLESS = 'true';`

| Caso | Passos | Esperado |
| --- | --- | --- |
| Fluxo completo | `POST` `{ url: base + '/app', requireLogin: true, scenarios: ['load'], loadRepeats: 2 }`; esperar `waiting_login`; `POST continue` | `continue` → 204; execução termina `done`; existe `<dataDir>/sessions/127.0.0.1_<porta>.json`; `hits['/app#logado'] === 2` |
| Sessão reaproveitada | nova execução **sem** `requireLogin` na mesma URL, `loadRepeats: 1` | nunca passa por `waiting_login`; `hits['/app#logado']` aumenta em 1 |
| `continue` fora de hora | `POST continue` na execução já `done` | 409 |
| Id desconhecido | `POST /api/runs/nao-existe/continue` | 404 |
| Tempo esgotado | definir `process.env.SONDAGEM_LOGIN_TIMEOUT_MS = '500'`, criar execução com `requireLogin: true`, não confirmar | `failed`, `error === 'Tempo de login esgotado.'`; o arquivo de sessão anterior continua com o mesmo conteúdo; apagar a variável ao final |

O caso "janela fechada" não é automatizável de fora do runner; fica na verificação manual (tarefa 4.2).

## Risks / Trade-offs

- [Janela visível não abre em ambiente sem interface gráfica (WSL sem WSLg, servidor)] → A execução falha com o erro do Playwright no log. Documentar no README que o login exige ambiente gráfico.
- [A primeira ação pode alocar memória de inicialização e inflar a inclinação] → Limite calibrável (`leakThresholdMB`); o documento-fonte recomenda medir a linha de base da aplicação e usar 10× a inclinação dela, com piso de 0,1.
- [Ação que não devolve a página ao mesmo estado gera falso positivo] → Documentar: a ação deve abrir e fechar algo, ou alternar um estado.
- [Sessão expira e a execução mede a tela de login] → Limitação desta fase; resolvida na fase 4.
- [Arquivo de sessão contém cookies] → Fica em `backend/data/` (ignorado pelo git); README avisa para não compartilhar e para usar só contas de teste.
- [`SONDAGEM_LOGIN_HEADLESS` usado fora de testes impediria o login] → Documentado como exclusivo de testes; padrão é janela visível.

## Migration Plan

Só acréscimos. Execuções gravadas na fase 1 continuam válidas (não têm `results.leak`). Para desfazer: remover `leak` do registro e a chamada a `loginGate`.
