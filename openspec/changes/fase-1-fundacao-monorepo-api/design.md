# Design

## Context

O repositório contém apenas `openspec/` e `.claude/`. Não há código. O documento-fonte é `openspec/Sondagem — documentação de construção.md` (seções "Monorepo com Turborepo", "Backend", "Métricas e teste de vazamento → Carregamento" e "Contrato da API"). A máquina de desenvolvimento usa Linux (WSL2), Node.js 24 e npm 11; o projeto exige Node.js 20 ou superior.

Este design é escrito para ser seguido literalmente. **Nomes de arquivos, nomes de campos JSON, mensagens de erro e comandos abaixo são contratos**: as fases seguintes dependem deles.

## Goals / Non-Goals

**Goals:**
- Monorepo funcionando com `npm install`, `npm run check`, `npm test` e `npm run dev` na raiz.
- API com criação, listagem e consulta de execuções, com validação e persistência.
- Teste de carregamento funcionando de ponta a ponta contra uma página real.
- Estrutura que permite acrescentar um cenário novo criando um arquivo em `backend/scenarios/` e uma linha em `backend/scenarios/index.js`.

**Non-Goals:**
- Teste de vazamento, login e rota `continue` (fase 2).
- Frontend (fase 3). O workspace `frontend` só entra no `package.json` da raiz na fase 3.
- Cancelamento, detecção de sessão expirada, comparação (fase 4).
- Autenticação da API, uso em rede, execução em paralelo.

## Decisions

### D1. Estrutura de arquivos desta fase

```
(raiz do repositório)
├── package.json
├── turbo.json
├── .gitignore
└── backend/
    ├── package.json
    ├── server.js              rotas da API (exporta `app`)
    ├── runner.js              execuções: memória, disco, fila, navegador
    ├── lib/
    │   ├── paths.js           dataDir() — pasta de dados
    │   ├── stats.js           median, round (funções puras)
    │   ├── fields.js          validação de campos numéricos e de texto
    │   └── validation.js      validateRunRequest(body)
    ├── scenarios/
    │   ├── index.js           registro: export const SCENARIOS = { load }
    │   └── load.js            teste de carregamento
    ├── scripts/
    │   └── check.js           roda `node --check` em todos os .js
    ├── tests/
    │   ├── helpers/fixture-server.js
    │   ├── stats.test.js
    │   ├── validation.test.js
    │   └── api.test.js
    └── data/                  criada automaticamente; ignorada pelo git
        └── runs/<id>.json
```

O documento-fonte cita só `server.js` e `runner.js`. Mantemos os dois com as mesmas responsabilidades e acrescentamos `lib/` e `scenarios/` porque (a) funções puras ficam testáveis sem abrir navegador e (b) o projeto terá 16 cenários no total; um arquivo por cenário evita um `runner.js` gigante. Alternativa descartada: tudo em `runner.js` — inviável de manter e de testar.

A pasta de testes chama-se `tests` (com "s"), não `test`: no Node 20, `node --test` executa **todo** `.js` dentro de pastas chamadas `test`, inclusive os helpers. Com `tests/` só rodam os arquivos `*.test.js`.

### D2. Arquivos da raiz (conteúdo exato)

`package.json` — troque `<VERSAO_NPM>` pela saída de `npm -v` (ex.: `11.13.0`). O campo `packageManager` é obrigatório no Turborepo 2.

```json
{
  "name": "sondagem",
  "private": true,
  "license": "AGPL-3.0-only",
  "packageManager": "npm@<VERSAO_NPM>",
  "workspaces": ["backend"],
  "scripts": {
    "dev": "turbo run dev",
    "build": "turbo run build",
    "check": "turbo run check",
    "test": "turbo run test"
  },
  "devDependencies": {
    "turbo": "^2.1.0"
  },
  "engines": {
    "node": ">=20"
  }
}
```

`turbo.json`:

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "dev": { "cache": false, "persistent": true },
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**", ".angular/cache/**"] },
    "check": {},
    "test": { "cache": false }
  }
}
```

`.gitignore`: **já existe na raiz** (junto com `README.md` e `LICENSE`, AGPL-3.0). Não recrie; apenas confira que contém estas linhas:

```
node_modules
.turbo
.angular
dist
backend/data
```

### D3. `backend/package.json` (conteúdo exato)

```json
{
  "name": "backend",
  "version": "1.0.0",
  "private": true,
  "license": "AGPL-3.0-only",
  "type": "module",
  "scripts": {
    "start": "node server.js",
    "dev": "node --watch server.js",
    "check": "node scripts/check.js",
    "build": "node scripts/check.js",
    "test": "node --test --test-concurrency=1"
  },
  "dependencies": {
    "cors": "^2.8.5",
    "express": "^4.21.0",
    "playwright": "^1.47.0"
  }
}
```

- Express 4 em vez de `node:http` puro: roteamento, JSON e CORS prontos, menos código para errar.
- `node:test` (embutido) em vez de Jest/Vitest: nenhuma dependência nova.
- `--test-concurrency=1`: os testes abrem navegador; rodar um arquivo por vez evita disputa de CPU, que distorce medições.
- `build` = `check`: o backend não gera artefatos.

### D4. `backend/scripts/check.js`

`node --check` só confere um arquivo por chamada, então o script percorre a pasta:

```js
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'data']);

function listJs(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

let failed = false;
for (const file of listJs(root)) {
  const r = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (r.status !== 0) {
    failed = true;
    console.error(`Erro de sintaxe: ${file}`);
  }
}
process.exit(failed ? 1 : 0);
```

### D5. Formato da execução (contrato JSON)

```json
{
  "id": "0b6f6c0e-…(UUID v4)",
  "createdAt": "2026-11-14T15:00:00.000Z",
  "url": "https://example.com/",
  "requireLogin": false,
  "scenarios": ["load"],
  "config": { "loadRepeats": 3 },
  "status": "queued",
  "error": null,
  "logs": [{ "at": "2026-11-14T15:00:00.100Z", "level": "info", "message": "Execução iniciada." }],
  "results": {
    "load": {
      "samples": [
        { "index": 1, "ttfbMs": 120.4, "fcpMs": 310.2, "domContentLoadedMs": 350.0, "loadMs": 600.9, "heapMB": 4.812, "domNodes": 312 }
      ],
      "median": { "ttfbMs": 120.4, "fcpMs": 310.2, "domContentLoadedMs": 350.0, "loadMs": 600.9, "heapMB": 4.812, "domNodes": 312 }
    }
  }
}
```

Regras:
- `id`: `crypto.randomUUID()`.
- `url`: valor normalizado por `new URL(...).href`.
- `scenarios`: sem repetição e **na ordem do registro** `SCENARIOS` (não na ordem enviada).
- `config`: campo **adicional** ao documento-fonte. Guarda os parâmetros já validados e com padrão aplicado. A fase 4 (comparação) precisa dele.
- `results`: objeto com uma chave por cenário; começa `{}`.
- Arredondamento: tempos em ms com 1 casa; `heapMB` com 3 casas; `domNodes` inteiro (mediana arredondada com `Math.round`).
- Status possíveis nesta fase: `queued`, `running`, `done`, `failed`. (`waiting_login` entra na fase 2, `cancelled` na fase 4.)

### D6. Funções puras

`backend/lib/stats.js`:

```js
export function median(values) {
  const nums = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export function round(value, decimals) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}
```

`backend/lib/paths.js`:

```js
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Lida a cada chamada (e não na carga do módulo) para os testes poderem trocar a pasta.
export function dataDir() {
  return process.env.SONDAGEM_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
}
```

`backend/lib/fields.js` (as fases seguintes acrescentam funções aqui):

```js
// Retorna { value } ou { error }.
export function intField(raw, { label, min, max, def }) {
  if (raw === undefined || raw === null || raw === '') return { value: def };
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    return { error: `${label} deve ser um número inteiro de ${min} a ${max}.` };
  }
  return { value: raw };
}
```

`backend/lib/validation.js`:

```js
import { SCENARIOS } from '../scenarios/index.js';

const fail = (error) => ({ ok: false, error });

export function validateRunRequest(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return fail('O corpo deve ser um objeto JSON.');
  }
  if (typeof body.url !== 'string' || body.url.trim() === '') return fail('Informe a URL.');
  let parsed;
  try {
    parsed = new URL(body.url.trim());
  } catch {
    return fail('URL inválida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return fail('A URL deve começar com http:// ou https://.');
  }
  if (!Array.isArray(body.scenarios) || body.scenarios.length === 0) {
    return fail('Escolha pelo menos um teste.');
  }
  for (const id of body.scenarios) {
    if (typeof id !== 'string' || !Object.hasOwn(SCENARIOS, id)) {
      return fail(`Teste desconhecido: ${String(id)}.`);
    }
  }
  if (body.requireLogin !== undefined && typeof body.requireLogin !== 'boolean') {
    return fail('O campo requireLogin deve ser true ou false.');
  }
  const scenarios = Object.keys(SCENARIOS).filter((id) => body.scenarios.includes(id));
  const config = {};
  for (const id of scenarios) {
    const r = SCENARIOS[id].validate(body);
    if (r.error) return fail(r.error);
    Object.assign(config, r.config);
  }
  return {
    ok: true,
    value: { url: parsed.href, requireLogin: body.requireLogin === true, scenarios, config },
  };
}
```

A ordem das verificações acima é a ordem em que os erros são devolvidos. As mensagens são contratos.

### D7. Contrato de um cenário

Cada arquivo em `backend/scenarios/` exporta por padrão um objeto:

```js
export default {
  id: 'load',                 // chave usada em `scenarios` e em `results`
  validate(body) {},          // recebe o corpo do POST; retorna { config: {...} } ou { error: 'texto' }
  async run(ctx) {},          // executa; lança Error em caso de falha
};
```

`ctx` (montado em `runner.js`):

| Campo | Tipo | Uso |
| --- | --- | --- |
| `ctx.run` | objeto | A execução (somente leitura para o cenário, exceto via `setResult`) |
| `ctx.config` | objeto | Atalho para `run.config` |
| `ctx.browser` | Browser do Playwright | Navegador já aberto |
| `ctx.newContext(extra?)` | função async | Cria um contexto novo (`browser.newContext`). **Sempre** use esta função, nunca `browser.newContext` direto: as fases 2, 4 e 5 acrescentam comportamento aqui |
| `ctx.log(level, message)` | função | Acrescenta ao log e grava em disco |
| `ctx.setResult(id, value)` | função | Faz `run.results[id] = value` e grava em disco |

`backend/scenarios/index.js`:

```js
import load from './load.js';

// A ordem das chaves é a ordem de execução.
export const SCENARIOS = { load };
```

### D8. `backend/scenarios/load.js`

```js
import { intField } from '../lib/fields.js';
import { median, round } from '../lib/stats.js';

const METRICS = [
  ['ttfbMs', 1], ['fcpMs', 1], ['domContentLoadedMs', 1], ['loadMs', 1], ['heapMB', 3], ['domNodes', 0],
];

export function computeMedian(samples) {
  const out = {};
  for (const [key, decimals] of METRICS) {
    out[key] = round(median(samples.map((s) => s[key])), decimals);
  }
  return out;
}

async function measureOnce(ctx, index) {
  const context = await ctx.newContext();
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.goto(ctx.run.url, { waitUntil: 'load', timeout: 60000 });
    // loadEventEnd só é preenchido depois que o evento load termina.
    await page.waitForFunction(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return Boolean(nav) && nav.loadEventEnd > 0;
    }, null, { timeout: 10000 });
    await page.waitForTimeout(300); // tempo para o FCP ser registrado
    const t = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      return {
        ttfbMs: nav.responseStart,
        fcpMs: fcp ? fcp.startTime : null,
        domContentLoadedMs: nav.domContentLoadedEventEnd,
        loadMs: nav.loadEventEnd,
      };
    });
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = (name) => {
      const found = metrics.find((m) => m.name === name);
      return found ? found.value : null;
    };
    const heapBytes = metric('JSHeapUsedSize');
    return {
      index,
      ttfbMs: round(t.ttfbMs, 1),
      fcpMs: round(t.fcpMs, 1),
      domContentLoadedMs: round(t.domContentLoadedMs, 1),
      loadMs: round(t.loadMs, 1),
      heapMB: heapBytes === null ? null : round(heapBytes / 1048576, 3),
      domNodes: metric('Nodes'),
    };
  } finally {
    await context.close();
  }
}

export default {
  id: 'load',
  validate(body) {
    const r = intField(body.loadRepeats, { label: 'Repetições do carregamento', min: 1, max: 10, def: 3 });
    if (r.error) return { error: r.error };
    return { config: { loadRepeats: r.value } };
  },
  async run(ctx) {
    const total = ctx.config.loadRepeats;
    const result = { samples: [], median: null };
    for (let i = 1; i <= total; i++) {
      const sample = await measureOnce(ctx, i);
      result.samples.push(sample);
      result.median = computeMedian(result.samples);
      ctx.setResult('load', result);
      ctx.log('info', `Carregamento ${i}/${total}: load em ${sample.loadMs} ms.`);
    }
  },
};
```

Origem das métricas (igual ao documento-fonte): TTFB = `navigation.responseStart`; FCP = entrada `first-contentful-paint`; DOMContentLoaded = `navigation.domContentLoadedEventEnd`; Load = `navigation.loadEventEnd`; heap = CDP `JSHeapUsedSize`; nós = CDP `Nodes`. "Contexto novo" (`browser.newContext()`) garante cache vazio a cada medição.

### D9. `backend/runner.js`

Responsabilidades: guardar execuções (Map em memória + arquivos), fila serial, abrir/fechar o navegador, chamar os cenários.

```js
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './lib/paths.js';
import { SCENARIOS } from './scenarios/index.js';

const ACTIVE = ['queued', 'running'];
const runs = new Map();
let queue = Promise.resolve();

function runsDir() {
  const dir = join(dataDir(), 'runs');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function saveRun(run) {
  const file = join(runsDir(), `${run.id}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(run, null, 2));
  renameSync(tmp, file); // troca atômica: nunca deixa arquivo pela metade
}

export function log(run, level, message) {
  run.logs.push({ at: new Date().toISOString(), level, message });
  saveRun(run);
}

export function setStatus(run, status) {
  run.status = status;
  saveRun(run);
}

// Carrega as execuções do disco. Chamada ao subir o servidor e nos testes.
export function init() {
  runs.clear();
  for (const name of readdirSync(runsDir())) {
    if (!name.endsWith('.json')) continue;
    try {
      const run = JSON.parse(readFileSync(join(runsDir(), name), 'utf8'));
      if (ACTIVE.includes(run.status)) {
        run.status = 'failed';
        run.error = 'O servidor foi reiniciado durante a execução.';
        run.logs.push({ at: new Date().toISOString(), level: 'error', message: run.error });
        saveRun(run);
      }
      runs.set(run.id, run);
    } catch {
      console.error(`Arquivo de execução ignorado (inválido): ${name}`);
    }
  }
}

export function createRun(value) {
  const run = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    url: value.url,
    requireLogin: value.requireLogin,
    scenarios: value.scenarios,
    config: value.config,
    status: 'queued',
    error: null,
    logs: [],
    results: {},
  };
  runs.set(run.id, run);
  saveRun(run);
  queue = queue.then(() => executeRun(run)).catch((err) => console.error(err));
  return run;
}

export function getRun(id) {
  return runs.get(id) ?? null;
}

export function listRuns() {
  return [...runs.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ id, url, status, createdAt, scenarios }) => ({ id, url, status, createdAt, scenarios }));
}

// Usada pelos testes para esperar a fila esvaziar.
export function whenIdle() {
  return queue;
}

async function executeRun(run) {
  let browser = null;
  try {
    setStatus(run, 'running');
    log(run, 'info', 'Execução iniciada.');
    browser = await chromium.launch({ headless: process.env.SONDAGEM_HEADLESS !== 'false' });
    const ctx = {
      run,
      config: run.config,
      browser,
      newContext: (extra = {}) => browser.newContext({ ...extra }),
      log: (level, message) => log(run, level, message),
      setResult: (id, value) => {
        run.results[id] = value;
        saveRun(run);
      },
    };
    for (const id of run.scenarios) {
      log(run, 'info', `Teste "${id}" iniciado.`);
      await SCENARIOS[id].run(ctx);
      log(run, 'info', `Teste "${id}" concluído.`);
    }
    setStatus(run, 'done');
    log(run, 'info', 'Execução concluída.');
  } catch (err) {
    run.error = err && err.message ? err.message : String(err);
    log(run, 'error', `Falha: ${run.error}`);
    setStatus(run, 'failed');
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
```

Decisões embutidas:
- **Fila serial** (cadeia de promessas): duas medições ao mesmo tempo disputam CPU e distorcem os números. Alternativa descartada: paralelismo.
- **Navegador por execução**: aberto no início de `executeRun`, fechado no `finally`.
- **Headless por padrão**, com `SONDAGEM_HEADLESS=false` para ver o navegador. O documento-fonte diz "os testes seguem em modo sem interface" (versão atual) e "o sistema sempre roda com interface gráfica" (recursos planejados); a variável de ambiente atende aos dois sem mudar código.
- **Gravação síncrona** a cada log/status/resultado: volume baixo (dezenas de gravações por execução); simplicidade vence.
- Execuções ativas encontradas no disco ao iniciar viram `failed` com `O servidor foi reiniciado durante a execução.`

### D10. `backend/server.js`

```js
import express from 'express';
import cors from 'cors';
import { pathToFileURL } from 'node:url';
import * as runner from './runner.js';
import { validateRunRequest } from './lib/validation.js';

export const app = express();
app.use(cors({ origin: 'http://localhost:4200' }));
app.use(express.json({ limit: '100kb' }));

app.post('/api/runs', (req, res) => {
  const r = validateRunRequest(req.body);
  if (!r.ok) return res.status(400).json({ error: r.error });
  res.status(201).json(runner.createRun(r.value));
});

app.get('/api/runs', (req, res) => {
  res.json(runner.listRuns());
});

app.get('/api/runs/:id', (req, res) => {
  const run = runner.getRun(req.params.id);
  if (!run) return res.status(404).json({ error: 'Execução não encontrada.' });
  res.json(run);
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Rota não encontrada.' });
});

// Precisa ter 4 parâmetros para o Express tratar como manipulador de erro.
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    return res.status(400).json({ error: 'JSON inválido.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Erro interno.' });
});

// Só sobe o servidor quando o arquivo é executado direto (não quando importado por testes).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runner.init();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`API do Sondagem em http://localhost:${port}`);
  });
}
```

- Escuta em `127.0.0.1` por padrão: a API abre navegador em qualquer URL pedida, então não deve ficar exposta na rede.
- As fases seguintes acrescentam rotas **antes** do bloco `app.use('/api', …)` de 404.

### D11. Testes automatizados

`backend/tests/helpers/fixture-server.js` — servidor HTTP local usado nos testes (as fases seguintes acrescentam rotas):

```js
import http from 'node:http';

// Retorna { url, hits, close }. `hits` conta os pedidos por caminho.
export async function startFixtureServer() {
  const hits = {};
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    hits[path] = (hits[path] || 0) + 1;
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><h1>Página de teste</h1><p>Texto visível.</p></body></html>');
    } else if (path === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'max-age=3600' });
      res.end('body { font-family: sans-serif; }');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
```

Padrão para os arquivos de teste que usam a API:

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SONDAGEM_DATA_DIR = mkdtempSync(join(tmpdir(), 'sondagem-'));
const { app } = await import('../server.js');
const runner = await import('../runner.js');
// before: runner.init(); server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`
// after: await runner.whenIdle(); server.close(); fixture.close()
```

Função auxiliar de espera, definida no próprio teste: consulta `GET /api/runs/:id` a cada 200 ms até `status` ser `done` ou `failed`, com limite de 60 s.

Casos mínimos (cada um é um `test(...)`):

| Arquivo | Caso |
| --- | --- |
| `stats.test.js` | mediana ímpar `[100,300,200]` → 200; par `[100,200,300,400]` → 250; ignora `null`; lista vazia → `null`; `round(1.2345, 2)` → 1.23 |
| `validation.test.js` | corpo não objeto; URL ausente; `ftp://`; `file://`; `scenarios` vazio/ausente; teste desconhecido (mensagem contém o nome); `loadRepeats` 0, 11, 2.5 e `"3"` (texto) → erro; pedido válido aplica padrão 3 e `requireLogin: false` |
| `api.test.js` | `GET /api/runs` → `[]`; `POST` com JSON quebrado → 400; `POST` sem testes → 400; `GET /api/runs/nao-existe` → 404; `POST` válido com `loadRepeats: 2` na página fixture → 201, termina `done`, 2 amostras, `ttfbMs <= loadMs`, `heapMB > 0`, `domNodes > 0`, mediana preenchida; `hits['/style.css'] === 2` (cache não reaproveitado); URL `http://127.0.0.1:1/` → `failed` com `error` não vazio; duas execuções seguidas → a segunda fica `queued` enquanto a primeira está `running`; histórico: a mais recente primeiro; `OPTIONS /api/runs` com `Origin: http://localhost:4200` devolve o cabeçalho CORS; persistência: após `runner.init()` a execução `done` continua igual; gravar à mão um arquivo com `status: "running"` em `data/runs/` e chamar `runner.init()` → vira `failed` |

## Risks / Trade-offs

- [O Chromium não abre no Linux/WSL por falta de bibliotecas] → Instalar com `npx playwright install --with-deps chromium` (pede `sudo`). Se o agente não puder usar `sudo`, parar e pedir ao usuário que rode o comando.
- [FCP pode vir `null` em páginas sem pintura ou em headless] → A mediana ignora `null`; o contrato permite `fcpMs: null`.
- [Medições variam com a carga da máquina] → Mediana de N medições e fila serial. Os testes automatizados só conferem relações (`> 0`, `<=`), nunca valores absolutos.
- [`turbo` 2 exige `packageManager`] → Campo incluído no `package.json` da raiz.
- [Gravação síncrona em disco bloqueia o event loop por milissegundos] → Aceitável para ferramenta local com uma execução por vez.
- [A API aceita qualquer URL http/https, inclusive internas] → Escuta só em `127.0.0.1`; uso local por quem roda a ferramenta.

## Migration Plan

Projeto novo: não há migração. Para desfazer, basta remover os arquivos criados nesta fase.
