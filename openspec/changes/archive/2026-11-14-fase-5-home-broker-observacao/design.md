# Design

## Context

Estado esperado ao começar: fases 1–4 completas. Em especial, `runner.js` tem `executeRun` com `ctx.signal`, `ctx.checkpoint`, `ctx.sleep`, `ctx.checkSession`, `ctx.withReauth` e `ctx.newContext` (design da fase 4, D2), e o frontend tem `AppComponent`, `chart.ts`, `labels.ts`. Confira com `npm test` e `npm run check`. Fonte: seção "Foco: renderização de informações em home broker" do documento `openspec/Sondagem — documentação de construção.md` (tabela "O que medir", "Como instrumentar", cenários 1, 2, 3 e 8, "Configuração necessária" e "Limitações desse escopo").

Não há acesso a um home broker real durante a implementação. Por isso esta fase constrói primeiro um **simulador** local, e todos os testes rodam contra ele.

## Goals / Non-Goals

**Goals:**
- Proteção de escrita e regra de "só métricas" valendo para todo cenário de home broker (desta fase e da próxima).
- Um único script de instrumentação, com interface estável (`window.__sondagem`), reutilizado pela fase 6.
- Validação de campos de home broker guiada por tabela, para a fase 6 só acrescentar linhas.
- Formato de resultado genérico (`summary`/`table`/`series`) e um renderizador genérico na interface.

**Non-Goals:**
- Cenários que clicam, digitam, rolam ou mexem na rede (fase 6).
- Latência por canal que não seja WebSocket (SSE/polling: só contagem de atualizações pelo DOM — limitação do documento-fonte).
- Instrumentar iframes ou WebSockets abertos em Web Workers.
- Comparar resultados de home broker entre execuções.
- Gravar traces, capturas de tela ou HAR.

## Decisions

### D1. Arquivos

```
backend/
├── lib/write-guard.js                 NOVO  bloqueio de escrita
├── instrumentation/page-script.js     NOVO  função injetada na página
├── scenarios/broker/
│   ├── fields.js                      NOVO  tabela de campos + brokerConfig()
│   ├── common.js                      NOVO  abrir página instrumentada, esperar cotação, amostrar, observar
│   ├── trace.js                       NOVO  resumo de tarefas longas por tipo
│   ├── startup.js                     NOVO  broker-startup
│   ├── saved-session.js               NOVO  broker-saved-session
│   ├── streaming.js                   NOVO  broker-streaming
│   └── book.js                        NOVO  broker-book
├── sim/
│   ├── server.js                      NOVO  simulador (HTTP + WebSocket)
│   └── public/{index.html,app.js}     NOVO  página do simulador
└── tests/{write-guard,broker-fields,broker-observation}.test.js   NOVOS
```

Alterados: `backend/runner.js`, `backend/lib/validation.js`, `backend/lib/fields.js`, `backend/scenarios/index.js`, `backend/package.json`; frontend conforme D11.

### D2. Simulador — `backend/sim/`

`backend/package.json`: acrescentar `"sim": "node sim/server.js"` em `scripts` e `"devDependencies": { "ws": "^8.18.0" }`; rodar `npm install` na raiz.

`sim/server.js` exporta `startSim({ port = 0, tickMs = 100 } = {})` e devolve `{ url, baseUrl, hits, pause(), resume(), close() }`. Quando executado direto (mesmo teste de `import.meta.url` usado em `server.js`), sobe na porta 4300 e imprime o endereço.

Rotas HTTP:

| Rota | Comportamento |
| --- | --- |
| `GET /` | serve `public/index.html` |
| `GET /app.js` | serve `public/app.js` |
| `GET /api/cotacoes` | `200` JSON `{ ok: true }`; conta `hits.cotacoes` |
| `POST /api/ordem` | `200`; conta `hits.ordem` (**nunca deve ser atingida com o bloqueio ligado**) |
| `POST /api/consulta` | `200` JSON; conta `hits.consulta` (simula leitura via POST) |
| `GET /privado` | cookie `sess=1` → mesma página de `/`; senão `302` → `/entrar` |
| `GET /entrar` | `<h1>Entrar</h1><input type="password">` + script `document.cookie = 'sess=1; path=/'` |

WebSocket (pacote `ws`, `new WebSocketServer({ server, path: '/feed' })`): a cada `tickMs`, envia a todos os clientes `JSON.stringify({ t: 'q', s: 'PETR4', p: <número aleatório entre 30 e 40 com 2 casas>, cpf: '123.456.789-09' })`. `pause()` para o envio; `resume()` retoma. Um segundo caminho `/chat` envia `{ t: 'chat' }` a cada 1 s (para testar o filtro).

`public/index.html` — elementos obrigatórios (ids são contratos para os testes):

```html
<div id="saldo">SALDO-SECRETO-918273</div>
<div>PETR4 <span id="preco"></span></div>
<table id="book"><tbody><!-- 10 linhas <tr><td>compra</td><td>venda</td></tr> --></tbody></table>
<table id="negocios"><tbody></tbody></table>
<button id="comprar">Enviar ordem</button>
<script src="/app.js"></script>
```

`public/app.js` — comportamento (lê opções de `location.search`):

| Situação | Comportamento |
| --- | --- |
| Ao carregar | `fetch('/api/cotacoes')`; `fetch('/api/ordem', { method: 'POST' }).catch(() => {})`; `fetch('/api/consulta', { method: 'POST' }).catch(() => {})`; abre `new WebSocket('ws://' + location.host + '/feed')` e outro em `/chat` |
| Mensagem `t === 'q'` | `#preco.textContent = p.toFixed(2)`; atualiza o texto das 10 linhas de `#book`; insere uma linha no topo de `#negocios` |
| Limite da lista | mantém no máximo 50 linhas em `#negocios`, exceto com `?semLimite=1` (cresce sem parar) |
| `?travar=1` | a cada 2 s roda um laço ocupado de 80 ms (`const fim = performance.now() + 80; while (performance.now() < fim) {}`) |
| `?vazar=1` | a cada mensagem faz `window.__vazamento.push(new Array(25000).fill(1))` (~100 KB) |
| `?atraso=N` | aplica a atualização do DOM `N` ms depois da mensagem (`setTimeout`) |
| `#comprar` | `fetch('/api/ordem', { method: 'POST' })` |

O texto `SALDO-SECRETO-918273` e o CPF existem só para o teste de privacidade: eles **nunca** podem aparecer no arquivo de uma execução.

### D3. Proteção de escrita — `backend/lib/write-guard.js`

```js
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_LISTED = 50;

// Instala o bloqueio no contexto. `onFirstBlock` é chamado uma vez, na primeira requisição bloqueada.
export async function installWriteGuard(context, run, onFirstBlock) {
  const allow = run.config.allowWriteUrlPatterns || [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const url = request.url();
    if (SAFE_METHODS.has(method) || allow.some((pattern) => url.includes(pattern))) {
      return route.continue();
    }
    const first = run.blockedWrites.count === 0;
    run.blockedWrites.count += 1;
    let reduced = 'url-invalida';
    try {
      const parsed = new URL(url);
      reduced = parsed.origin + parsed.pathname; // sem query string, sem fragmento
    } catch {}
    if (run.blockedWrites.requests.length < MAX_LISTED) {
      run.blockedWrites.requests.push({ method, url: reduced });
    }
    if (first) onFirstBlock(method, reduced);
    return route.abort('blockedbyclient');
  });
}
```

Validação (em `lib/validation.js`, parte comum, depois de `loginUrlPattern`):

```js
if (body.blockWrites !== undefined && typeof body.blockWrites !== 'boolean') {
  return fail('O campo blockWrites deve ser true ou false.');
}
const allow = body.allowWriteUrlPatterns ?? [];
if (!Array.isArray(allow) || allow.length > 20 ||
    allow.some((p) => typeof p !== 'string' || p.trim() === '' || p.length > 200)) {
  return fail('allowWriteUrlPatterns deve ser uma lista de até 20 textos de até 200 caracteres.');
}
// ...depois de calcular `scenarios`:
const hasBroker = scenarios.some((id) => id.startsWith('broker-'));
config.blockWrites = body.blockWrites ?? hasBroker;
config.allowWriteUrlPatterns = allow.map((p) => p.trim());
```

Em `runner.js`:
- `createRun`: acrescentar ao objeto `blockedWrites: { count: 0, requests: [] }`.
- `ctx.newContext` passa a ser assíncrono:

```js
newContext: async (extra = {}) => {
  const context = await browser.newContext({
    ...(existsSync(sessionFile) ? { storageState: sessionFile } : {}),
    ...(run.config.blockWrites ? { serviceWorkers: 'block' } : {}),
    ...extra,
  });
  if (run.config.blockWrites) {
    await installWriteGuard(context, run, (method, url) =>
      log(run, 'warn', `Requisição de escrita bloqueada: ${method} ${url}. Outras ocorrências não serão registradas no log.`));
  }
  return context;
},
```

- Depois de cada cenário terminar (no laço de `executeRun`) e no `catch`, chamar `saveRun(run)` para gravar `blockedWrites`.

Por que assim:
- **Bloquear por método** é a regra mais simples que impede ordens, transferências e cadastros sem conhecer a aplicação. Alternativa descartada: lista de URLs proibidas — exige conhecer cada aplicação e falha aberta.
- **`serviceWorkers: 'block'`**: requisições feitas por service worker não passam por `context.route`; bloqueá-los fecha essa brecha.
- **WebSocket não é interceptado**: a página precisa enviar as assinaturas de cotação. Risco registrado abaixo.
- A janela de login (`loginGate`) usa o próprio `browser.newContext()` e **não** passa por `ctx.newContext`: o bloqueio não a afeta.
- Os cenários `load` e `leak` já usam `await ctx.newContext()`, então continuam funcionando com a função assíncrona.

### D4. Regra de privacidade (vale para todo código desta fase e da próxima)

1. Código executado na página (`page.evaluate`, script injetado) só pode **devolver números, booleanos e `null`**. Nunca `textContent`, `innerHTML`, `value`, atributos, nem dados de mensagens.
2. Dentro da página é permitido olhar o **tamanho** de um texto (`.textContent.trim().length > 0`) ou comparar dois textos entre si, desde que o texto não saia da página.
3. Mensagens de log e de erro só podem conter: textos fixos, números, seletores/padrões informados pelo usuário e URLs reduzidas a origem + caminho.
4. Nada de `page.screenshot`, `page.content()`, HAR, vídeo ou trace em disco.

### D5. Instrumentação — `backend/instrumentation/page-script.js`

A função abaixo é passada a `context.addInitScript(pageInstrumentation, cfg)`. O Playwright a **serializa** e executa dentro da página antes de qualquer script da aplicação. Por isso ela **não pode usar imports nem variáveis de fora**. `cfg = { priceSelector: string | null, wsUrlFilter: string | null }`.

```js
export function pageInstrumentation(cfg) {
  if (window.top !== window || window.__sondagem) return; // só o documento principal, uma vez
  const MAX = 20000; // teto de itens guardados por lista
  const now = () => performance.now(); // ms desde o início da navegação
  const push = (list, value) => { if (list.length < MAX) list.push(value); };

  const state = {
    wsMessageTimes: [], wsOpens: [], wsCloses: [], sockets: new Set(),
    priceTimes: [],
    latencies: [],   // { t, ms }
    longTasks: [],   // { start, duration }
    excluded: [],    // { from, to } — janelas de coleta de lixo forçada
    frames: { running: false, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 },
    watchers: {},    // nome -> { selector, rowSelector, times: [] }
  };
  let lastWs = null;
  let lastWsUsed = null;
  let suspendedAt = null;

  // 1. WebSocket: registra só horários; não lê o conteúdo.
  const NativeWebSocket = window.WebSocket;
  const wsMatches = (url) => !cfg.wsUrlFilter || String(url).includes(cfg.wsUrlFilter);
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args, newTarget) {
      const ws = Reflect.construct(target, args, newTarget);
      if (wsMatches(args[0])) {
        state.sockets.add(ws);
        ws.addEventListener('open', () => push(state.wsOpens, now()));
        ws.addEventListener('message', () => { lastWs = now(); push(state.wsMessageTimes, lastWs); });
        ws.addEventListener('close', () => { push(state.wsCloses, now()); state.sockets.delete(ws); });
      }
      return ws;
    },
  });

  // 2. DOM: um único MutationObserver no documento inteiro.
  const within = (node, selector) => {
    try {
      const el = node.nodeType === 1 ? node : node.parentElement;
      return Boolean(el) && Boolean(el.closest(selector));
    } catch { return false; }
  };
  const addedMatches = (record, selector) => {
    try {
      for (const n of record.addedNodes) {
        if (n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector))) return true;
      }
    } catch {}
    return false;
  };
  const touches = (record, selector) => within(record.target, selector) || addedMatches(record, selector);
  const priceHasText = () => {
    try {
      const el = document.querySelector(cfg.priceSelector);
      return Boolean(el) && el.textContent.trim().length > 0; // só o tamanho; o texto não sai daqui
    } catch { return false; }
  };

  new MutationObserver((records) => {
    const t = now();
    let price = false;
    const touched = new Set();
    for (const r of records) {
      if (cfg.priceSelector && !price && touches(r, cfg.priceSelector)) price = true;
      for (const name in state.watchers) {
        if (!touched.has(name) && touches(r, state.watchers[name].selector)) touched.add(name);
      }
    }
    for (const name of touched) push(state.watchers[name].times, t);
    if (price && priceHasText()) {
      push(state.priceTimes, t);
      // cada mensagem de WebSocket é usada no máximo uma vez; ignora diferenças acima de 2 s
      if (lastWs !== null && lastWs !== lastWsUsed && t - lastWs <= 2000) {
        push(state.latencies, { t, ms: t - lastWs });
        lastWsUsed = lastWs;
      }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });

  // 3. Tarefas longas (> 50 ms)
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) push(state.longTasks, { start: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {}

  // 4. Quadros
  const onFrame = (t) => {
    const f = state.frames;
    if (!f.running) return;
    if (f.paused) {
      f.last = null;
    } else {
      if (f.last !== null) {
        const gap = t - f.last;
        f.total += 1;
        if (gap > 33) f.dropped += 1;
        if (gap > f.maxGapMs) f.maxGapMs = gap;
      }
      f.last = t;
    }
    requestAnimationFrame(onFrame);
  };

  const percentile = (sorted, p) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null;
  const overlapsExcluded = (start, duration) =>
    state.excluded.some((w) => start <= w.to && start + duration >= w.from);
  const countRows = (name) => {
    const w = state.watchers[name];
    if (!w || !w.rowSelector) return null;
    try { return document.querySelectorAll(`${w.selector} ${w.rowSelector}`).length; } catch { return null; }
  };

  window.__sondagem = {
    now,
    startFrames() {
      const f = state.frames;
      Object.assign(f, { running: true, paused: false, last: null, total: 0, dropped: 0, maxGapMs: 0 });
      requestAnimationFrame(onFrame);
    },
    stopFrames() { state.frames.running = false; },
    // Chamado antes/depois de uma coleta de lixo forçada: a pausa não conta como travamento.
    suspend() { suspendedAt = now(); state.frames.paused = true; },
    resume() {
      if (suspendedAt !== null) state.excluded.push({ from: suspendedAt, to: now() + 50 });
      suspendedAt = null;
      state.frames.paused = false;
    },
    watch(name, selector, rowSelector) {
      state.watchers[name] = { selector, rowSelector: rowSelector || null, times: [] };
    },
    // Só números. `since` em ms (mesma base de now()); 0 = desde o início.
    snapshot(since) {
      const s = since || 0;
      const lat = state.latencies.filter((l) => l.t >= s).map((l) => l.ms).sort((a, b) => a - b);
      const tasks = state.longTasks.filter((l) => l.start >= s && !overlapsExcluded(l.start, l.duration));
      const watchers = {};
      for (const name in state.watchers) {
        watchers[name] = {
          updates: state.watchers[name].times.filter((t) => t >= s).length,
          rows: countRows(name),
        };
      }
      return {
        nowMs: now(),
        ws: {
          messages: state.wsMessageTimes.filter((t) => t >= s).length,
          firstMessageMs: state.wsMessageTimes.length ? state.wsMessageTimes[0] : null,
          opens: state.wsOpens.length,
          closes: state.wsCloses.length,
        },
        price: {
          updates: state.priceTimes.filter((t) => t >= s).length,
          firstUpdateMs: state.priceTimes.length ? state.priceTimes[0] : null,
        },
        latency: {
          count: lat.length,
          p50: percentile(lat, 0.5),
          p95: percentile(lat, 0.95),
          max: lat.length ? lat[lat.length - 1] : null,
        },
        longTasks: {
          count: tasks.length,
          totalMs: tasks.reduce((sum, l) => sum + l.duration, 0),
          maxMs: tasks.reduce((max, l) => Math.max(max, l.duration), 0),
        },
        frames: { total: state.frames.total, dropped: state.frames.dropped, maxGapMs: state.frames.maxGapMs },
        watchers,
      };
    },
  };
}
```

Por que assim:
- **`Proxy` com `construct`** em vez de uma classe substituta: preserva `WebSocket.OPEN`, `instanceof` e o protótipo, então a aplicação não percebe diferença. Nosso ouvinte de `message` é registrado logo após a construção, antes dos da aplicação — o horário é o da chegada.
- **Observar `document` inteiro** em vez do elemento de preço: o elemento pode nem existir quando o script roda (SPA). Custo: um `closest()` por mutação.
- **`performance.now()`** tem como zero o início da navegação: "tempo até a primeira cotação" é diretamente `price.firstUpdateMs`.
- **Latência = mutação − última mensagem**: mede o atraso entre a chegada do dado e a mudança no DOM (definição do documento-fonte). Não inclui o tempo até o pixel ser pintado.

### D6. Campos de home broker — `backend/scenarios/broker/fields.js`

Acrescentar em `lib/fields.js`: `boolField(raw, { label, def })` → `{ value }` ou `{ error: '<label> deve ser true ou false.' }`.

```js
import { intField, textField, boolField } from '../../lib/fields.js';

// A fase 6 acrescenta linhas nesta tabela.
export const BROKER_FIELDS = {
  priceSelector:  { type: 'text', label: 'o seletor do elemento de preço' },
  wsUrlFilter:    { type: 'text', label: 'o filtro de URL do WebSocket', maxLength: 200 },
  readySelector:  { type: 'text', label: 'o seletor de tela pronta' },
  bookSelector:   { type: 'text', label: 'o seletor do livro de ofertas' },
  tradesSelector: { type: 'text', label: 'o seletor da lista de negócios' },
  rowSelector:    { type: 'text', label: 'o seletor de linha', def: 'tr' },
  observeSeconds:           { type: 'int', label: 'Duração da observação (s)', min: 10, max: 300, def: 120 },
  sampleIntervalSeconds:    { type: 'int', label: 'Intervalo entre amostras (s)', min: 2, max: 60, def: 10 },
  firstQuoteTimeoutSeconds: { type: 'int', label: 'Espera pela primeira cotação (s)', min: 5, max: 120, def: 30 },
  repeats:                  { type: 'int', label: 'Repetições', min: 1, max: 10, def: 3 },
  captureTrace:             { type: 'bool', label: 'captureTrace', def: false },
};

// required/optional: nomes de campos. Retorna { config: { broker: {...} } } ou { error }.
export function brokerConfig(body, required, optional = []) {
  const source = body.broker;
  if (source !== undefined && (source === null || typeof source !== 'object' || Array.isArray(source))) {
    return { error: 'O campo broker deve ser um objeto.' };
  }
  const input = source || {};
  const out = {};
  for (const name of [...required, ...optional]) {
    const spec = BROKER_FIELDS[name];
    const isRequired = required.includes(name);
    let r;
    if (spec.type === 'int') r = intField(input[name], spec);
    else if (spec.type === 'bool') r = boolField(input[name], spec);
    else r = textField(input[name], { label: spec.label, required: isRequired, maxLength: spec.maxLength || 500 });
    if (r.error) return { error: r.error };
    out[name] = r.value ?? spec.def ?? null;
  }
  return { config: { broker: out } };
}
```

Mudança em `lib/validation.js` — a junção das configurações passa a mesclar a chave `broker` em vez de sobrescrever:

```js
for (const id of scenarios) {
  const r = SCENARIOS[id].validate(body);
  if (r.error) return fail(r.error);
  const { broker, ...rest } = r.config;
  Object.assign(config, rest);
  if (broker) config.broker = { ...(config.broker || {}), ...broker };
}
```

O documento-fonte fala em observar "por 2 a 5 minutos". Aceitamos de 10 a 300 s (padrão 120): o mínimo de 10 s existe para os testes automatizados e para ensaios rápidos; a interface indica "recomendado: 120 a 300".

### D7. Utilitários dos cenários — `backend/scenarios/broker/common.js`

Funções (todas recebem `ctx`; siga as assinaturas):

| Função | O que faz |
| --- | --- |
| `item(key, label, value, unit)` | devolve `{ key, label, value, unit }`; `value` numérico é arredondado com `round(value, 2)`; `null` fica `null` |
| `async openPage(ctx)` | `context = await ctx.newContext()`; `await context.addInitScript(pageInstrumentation, { priceSelector: ctx.config.broker.priceSelector ?? null, wsUrlFilter: ctx.config.broker.wsUrlFilter ?? null })`; `page = await context.newPage()`; `cdp = await context.newCDPSession(page)`; `Performance.enable`; `HeapProfiler.enable`; devolve `{ context, page, cdp }` |
| `async navigate(ctx, page)` | `await page.goto(ctx.run.url, { waitUntil: 'domcontentloaded', timeout: 60000 })`; `await ctx.checkSession(page)` |
| `async waitFirstQuote(ctx, page)` | `page.waitForFunction(() => window.__sondagem.snapshot(0).price.firstUpdateMs !== null, null, { timeout: firstQuoteTimeoutSeconds * 1000 })`; em caso de erro **e** `!ctx.signal.aborted`, lança `new Error(\`Nenhuma cotação apareceu em ${s} s no elemento "${priceSelector}". Fora do horário de pregão não há cotações; confira também o seletor.\`)`; com o sinal abortado, relança o erro original |
| `async snapshot(page, sinceMs)` | `page.evaluate((s) => window.__sondagem.snapshot(s), sinceMs)` |
| `async sampleMemory(page, cdp)` | `await page.evaluate(() => window.__sondagem.suspend())`; `await cdp.send('HeapProfiler.collectGarbage')`; lê `Performance.getMetrics` (`JSHeapUsedSize`, `Nodes`); `await page.evaluate(() => window.__sondagem.resume())`; devolve `{ heapMB, domNodes }` |
| `async observe(ctx, page, cdp, onSample)` | `start = Date.now()`; laço enquanto `elapsed < observeSeconds`: `await ctx.sleep(min(sampleIntervalSeconds, restante) * 1000)`; `ctx.checkpoint()`; `await ctx.checkSession(page)`; `mem = await sampleMemory(page, cdp)`; `await onSample(elapsedSegundos, mem)` |
| `frameItems(frames)` | 3 itens: `framesTotal` "Quadros observados", `framesDropped` "Quadros perdidos (> 33 ms)", `framesDroppedPct` "Quadros perdidos" em `%` (0 se `total === 0`), mais `frameMaxGapMs` "Maior intervalo entre quadros" em `ms` |
| `longTaskItems(longTasks)` | `longTaskCount` "Tarefas longas (> 50 ms)", `longTaskTotalMs` "Tempo em tarefas longas" (`ms`), `longTaskMaxMs` "Maior tarefa longa" (`ms`) |

Todo cenário segue o esqueleto:

```js
await ctx.withReauth(async () => {
  const { context, page, cdp } = await openPage(ctx);
  try {
    await navigate(ctx, page);
    // ... medir ...
  } finally {
    await context.close().catch(() => {});
  }
});
```

### D8. Os quatro cenários

Formato de resultado (contrato com a interface):

```json
{
  "summary": [{ "key": "firstQuoteMs", "label": "Tempo até a primeira cotação (mediana)", "value": 812.4, "unit": "ms" }],
  "table": { "columns": [{ "key": "index", "label": "#" }], "rows": [{ "index": 1 }] },
  "series": [{ "key": "heapMB", "label": "Heap após coleta de lixo", "unit": "MB", "xLabel": "s", "points": [{ "x": 10, "y": 41.2 }] }]
}
```

Registro em `scenarios/index.js`, nesta ordem: `load`, `leak`, `'broker-startup'`, `'broker-saved-session'`, `'broker-streaming'`, `'broker-book'`.

**`broker-startup`** (`startup.js`) — `brokerConfig(body, ['priceSelector'], ['wsUrlFilter', 'repeats', 'firstQuoteTimeoutSeconds'])`.
Para `i` de 1 a `repeats` (com `ctx.checkpoint()` no início e a medição dentro de `ctx.withReauth`): `openPage` → `navigate` → `waitFirstQuote` → `snap = snapshot(page, 0)` → tempos de navegação (mesmo `page.evaluate` do cenário `load`, sem `loadMs`) → linha `{ index, firstQuoteMs: snap.price.firstUpdateMs, firstWsMessageMs: snap.ws.firstMessageMs, ttfbMs, fcpMs, domContentLoadedMs }` (1 casa decimal) → `setResult` → log `Inicialização i/N: primeira cotação em X ms.`
Resumo (medianas, unidade `ms`): `firstQuoteMs` "Tempo até a primeira cotação (mediana)", `firstWsMessageMs` "Tempo até a primeira mensagem de WebSocket (mediana)", `ttfbMs` "TTFB (mediana)", `fcpMs` "First Contentful Paint (mediana)", `domContentLoadedMs` "DOMContentLoaded (mediana)". Colunas da tabela: `#`, "1ª cotação (ms)", "1ª mensagem WS (ms)", "TTFB (ms)", "FCP (ms)", "DOMContentLoaded (ms)".

**`broker-saved-session`** (`saved-session.js`) — `brokerConfig(body, ['priceSelector'], ['readySelector', 'repeats', 'firstQuoteTimeoutSeconds'])`.
Antes de tudo: `if (!existsSync(sessionPath(ctx.run.url))) throw new Error(\`Não há sessão salva para ${host}. Rode antes uma execução com "Exige login".\`)`.
Para cada repetição: `openPage` → `navigate` → `ready = readySelector ?? priceSelector` → `await page.waitForSelector(ready, { state: 'visible', timeout: firstQuoteTimeoutSeconds * 1000 })` (erro, sem abort: `A tela não ficou utilizável em ${s} s (elemento "${ready}" não visível).`) → `usableMs = await page.evaluate(() => window.__sondagem.now())` → linha `{ index, usableMs, domContentLoadedMs }`.
Resumo: `usableMs` "Tempo até a tela utilizável (mediana)", `domContentLoadedMs` "DOMContentLoaded (mediana)". Nenhuma senha é digitada: o cenário não tem nenhum `fill`/`type`.

**`broker-streaming`** (`streaming.js`) — `brokerConfig(body, ['priceSelector'], ['wsUrlFilter', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds', 'captureTrace'])`.
Passos: `openPage` → `navigate` → `waitFirstQuote` → `t0 = await page.evaluate(() => window.__sondagem.now())` → (se `captureTrace`: iniciar trace, ver D9) → `startFrames()` → `observe(...)` com `onSample`: acrescenta `{ x: elapsed, y: heapMB }` e `{ x: elapsed, y: domNodes }` às séries, recalcula o resumo com `snapshot(page, t0)` e chama `setResult` (progresso) → `stopFrames()` → resumo final.
Resumo, nesta ordem: `priceUpdates` "Atualizações do preço" (`un`), `priceUpdatesPerSecond` "Atualizações do preço por segundo" (`/s`), `wsMessages` "Mensagens de WebSocket" (`un`), `latencyCount` "Latências medidas" (`un`), `latencyP50Ms` "Latência de atualização (mediana)" (`ms`), `latencyP95Ms` "Latência de atualização (p95)" (`ms`), `latencyMaxMs` "Latência de atualização (máxima)" (`ms`), itens de `longTaskItems`, itens de `frameItems`, `heapSlopeMBPerMin` "Crescimento do heap" (`MB/min`, `linearSlope` com `x = segundos / 60`, 3 casas), `domNodesDelta` "Variação de nós DOM" (`nós`, último − primeiro).
Séries: `heapMB` ("Heap após coleta de lixo", `MB`, `xLabel: 's'`) e `domNodes` ("Nós DOM", `nós`).
Se `priceUpdates === 0` ao final: `ctx.log('warn', 'Nenhuma atualização de preço durante a observação. O feed está ativo?')`. Se `latencyCount === 0` e `priceUpdates > 0`: `ctx.log('warn', 'Nenhuma mensagem de WebSocket associada às atualizações; a latência não pôde ser medida (a aplicação pode usar outro canal).')`.

**`broker-book`** (`book.js`) — `brokerConfig(body, ['bookSelector'], ['tradesSelector', 'rowSelector', 'observeSeconds', 'sampleIntervalSeconds', 'firstQuoteTimeoutSeconds'])`.
Passos: `openPage` → `navigate` → `page.waitForSelector(bookSelector, { state: 'attached', timeout })` (erro, sem abort: `O livro de ofertas não apareceu em ${s} s (elemento "${bookSelector}").`) → `page.evaluate(({ b, t, r }) => { window.__sondagem.watch('book', b, r); if (t) window.__sondagem.watch('trades', t, r); }, {...})` → `t0` → `startFrames()` → `observe` com `onSample`: `snap = snapshot(page, t0)`; pontos nas séries `bookRows`, `tradesRows` (se houver) e `domNodes` → `stopFrames()`.
Resumo: `bookUpdates` "Atualizações do livro" (`un`), `bookUpdatesPerSecond` (`/s`), `tradesUpdates` e `tradesUpdatesPerSecond` (se houver `tradesSelector`), `longTaskItems`, `frameItems`, `bookRowsStart`/`bookRowsEnd` "Linhas do livro (início/fim)", `tradesRowsStart`/`tradesRowsEnd`, `domNodesDelta`.

### D9. Trace opcional — `backend/scenarios/broker/trace.js`

Só em `broker-streaming` com `captureTrace: true`.

1. Antes de `startFrames()`: `await ctx.browser.startTracing(page, { categories: ['devtools.timeline', 'v8', 'blink.user_timing'] })`.
2. Agendar a parada para `min(30, observeSeconds)` segundos depois (dentro do laço de `observe`, ao passar desse tempo): `const buffer = await ctx.browser.stopTracing()`.
3. `summarizeTrace(buffer)` (função pura, testável com um trace sintético):
   - `events = JSON.parse(buffer.toString('utf8')).traceEvents`.
   - Tarefas longas: eventos com `ph === 'X'`, `name === 'RunTask'` e `dur >= 50000` (microssegundos).
   - Para cada tarefa, entre os eventos `ph === 'X'` do mesmo `pid`/`tid` contidos no intervalo dela, pegar o de maior `dur` cujo `name` esteja no mapa abaixo; o tipo dele é o tipo da tarefa (`other` se não houver).
   - Mapa: `script` = `FunctionCall`, `EvaluateScript`, `v8.compile`, `TimerFire`, `EventDispatch`, `FireAnimationFrame`, `RunMicrotasks`; `layout` = `Layout`, `UpdateLayoutTree`; `paint` = `Paint`, `PrePaint`, `Layerize`, `Commit`; `gc` = `MajorGC`, `MinorGC`, `V8.GCScavenger`, `V8.GCCompactor`.
   - Devolve `[{ kind, count, totalMs }]` ordenado por `totalMs` decrescente.
4. O resultado ganha `table` com colunas "Tipo", "Tarefas", "Tempo total (ms)" e rótulos `script` → "JavaScript", `layout` → "Layout", `paint` → "Pintura", `gc` → "Coleta de lixo", `other` → "Outros".
5. O `buffer` é descartado; **nada é gravado em disco**. Se `stopTracing` falhar, registrar `warn` no log e seguir sem a tabela.
6. Garantir `stopTracing()` (com `.catch(() => {})`) no `finally` do cenário se o trace ainda estiver ativo.

### D10. Testes do backend

`tests/broker-fields.test.js` (sem navegador): `brokerConfig` exige campo obrigatório (mensagem contém o rótulo); aplica padrões (120, 10, 30, 3, `tr`); recusa `observeSeconds` 5 e 301; recusa `broker: "x"`; a mesclagem em `validateRunRequest` com dois cenários de home broker preserva os campos dos dois; `blockWrites` padrão `true` com cenário `broker-*` e `false` só com `load`; `allowWriteUrlPatterns: "/x"` → erro. `summarizeTrace` com trace sintético de 2 tarefas (uma `script`, uma `layout`).

`tests/write-guard.test.js` (simulador): execução `load` com `blockWrites: true` em `sim.baseUrl + '/'` → `hits.ordem === 0`, `hits.cotacoes >= 1`, `run.blockedWrites.count >= 2`, `requests` contém `{ method: 'POST', url: <baseUrl>/api/ordem }` sem `?`; com `allowWriteUrlPatterns: ['/api/consulta']` → `hits.consulta >= 1` e `hits.ordem === 0`; com `blockWrites: false` → `hits.ordem >= 1` e `blockedWrites.count === 0`.

`tests/broker-observation.test.js` (simulador com `tickMs: 100`; usar `observeSeconds: 10`, `sampleIntervalSeconds: 2`, `repeats: 2`, `firstQuoteTimeoutSeconds: 5`):

| Caso | Esperado |
| --- | --- |
| `broker-startup`, `priceSelector: '#preco'`, `wsUrlFilter: '/feed'` | `done`; 2 linhas; `firstQuoteMs > 0`; `firstWsMessageMs > 0` |
| `broker-startup` com `sim.pause()` antes | `failed`; `error` contém `#preco` e "pregão" |
| `broker-streaming` | `done`; `priceUpdates > 0`; `wsMessages > 0`; `latencyCount > 0`; `latencyP50Ms >= 0`; série `heapMB` com 5 pontos |
| `broker-streaming` em `/?atraso=50` | `latencyP50Ms >= 40` |
| `broker-streaming` em `/?travar=1` | `longTaskCount >= 3`; `longTaskMaxMs >= 50` |
| `broker-streaming` com `wsUrlFilter: '/chat'` | `latencyCount` pequeno (≤ 15) e `wsMessages <= 15` (só o canal de chat, 1 msg/s) |
| `broker-streaming` com `captureTrace: true` | resultado tem `table`; nenhum arquivo novo em `<dataDir>` além de `runs/` e `sessions/` |
| `broker-book`, `bookSelector: '#book'`, `tradesSelector: '#negocios'`, URL `/?semLimite=1` | `done`; `tradesRowsEnd > tradesRowsStart`; `bookUpdates > 0` |
| `broker-book` com `bookSelector: '#nao-existe'` | `failed`; `error` contém `#nao-existe` |
| `broker-saved-session` em `/privado` sem sessão | `failed`; `error` contém "Exige login" |
| `broker-saved-session` em `/privado` após execução com `requireLogin: true` (login headless) | `done`; `usableMs > 0` |
| Cancelar `broker-streaming` (`observeSeconds: 60`) após o 1º ponto | `cancelled`; `partial === true`; pelo menos 1 ponto |
| **Privacidade**: ler do disco o JSON de todas as execuções deste arquivo de teste | nenhum contém `SALDO-SECRETO-918273` nem `123.456.789-09` |
| **Somente leitura**: ao final de todos os casos | `sim.hits.ordem === 0` |

### D11. Interface

`api.service.ts`: tipos novos e campos opcionais.

```ts
export interface SummaryItem { key: string; label: string; value: number | null; unit: string; }
export interface ResultTable { columns: { key: string; label: string }[]; rows: Record<string, number | string | null>[]; }
export interface ResultSeries { key: string; label: string; unit: string; xLabel: string; points: { x: number; y: number }[]; }
export interface BrokerResult { summary: SummaryItem[]; table?: ResultTable; series?: ResultSeries[]; partial?: boolean; }
export interface BlockedWrites { count: number; requests: { method: string; url: string }[]; }
```

- `Run` ganha `blockedWrites?: BlockedWrites`; `RunResults` ganha a assinatura de índice `[scenario: string]: LoadResult | LeakResult | BrokerResult | undefined`.
- `CreateRunRequest` ganha `broker?: Record<string, string | number | boolean>`, `blockWrites?: boolean`, `allowWriteUrlPatterns?: string[]`.

`labels.ts` — acrescentar a `SCENARIO_LABELS`: `'broker-startup': 'Home broker — Inicialização'`, `'broker-saved-session': 'Home broker — Sessão salva'`, `'broker-streaming': 'Home broker — Streaming de cotações'`, `'broker-book': 'Home broker — Livro de ofertas e negócios'`.

`app.component.ts`:
- `brokerScenarios = [{ id, label, fields: string[] }]` — uma entrada por cenário, com os campos que ele usa (mesmas listas `required + optional` do backend). A fase 6 acrescenta entradas.
- `brokerFields = [{ name, label, type: 'text' | 'number' | 'checkbox', placeholder?, hint? }]` — uma entrada por campo de `BROKER_FIELDS`, com rótulos: "Seletor do elemento de preço", "Filtro de URL do WebSocket (opcional)", "Seletor de tela pronta (opcional)", "Seletor do livro de ofertas", "Seletor da lista de negócios (opcional)", "Seletor de linha" (padrão `tr`), "Duração da observação (s)" (dica: "recomendado: 120 a 300"), "Intervalo entre amostras (s)", "Espera pela primeira cotação (s)", "Repetições", "Detalhar tarefas longas (trace)".
- Estado: `form.brokerSelected: Record<string, boolean>`, `form.broker: Record<string, string | number | boolean | null>`, `form.blockWrites = true`, `form.allowWrite = ''` (padrões separados por vírgula).
- `visibleBrokerFields()` — campos usados por pelo menos um cenário marcado.
- `submit()`: acrescenta os ids marcados a `scenarios`; monta `body.broker` só com os campos visíveis e não vazios; se houver cenário de home broker, envia `blockWrites` e `allowWriteUrlPatterns` (lista sem itens vazios).
- `brokerResults = computed(() => Object.entries(current()?.results ?? {}).filter(([id]) => id.startsWith('broker-')))`.
- `seriesPoints(series)` → `chartPoints(series.points.map((p) => p.y))`.

`app.component.html` (novos `data-testid`):

| Elemento | `data-testid` |
| --- | --- |
| `<fieldset>` "Home broker" abaixo dos testes existentes | `broker-section` |
| Caixa de cada cenário | `scenario-<id>` (ex.: `scenario-broker-streaming`) |
| Campo de cada configuração (só os visíveis) | `broker-<name>` (ex.: `broker-priceSelector`) |
| "Bloquear requisições de escrita" (marcado por padrão) | `block-writes` |
| "Exceções (padrões de URL separados por vírgula)" | `allow-write` |
| Bloco de cada resultado de home broker | `broker-result-<id>` |
| Tabela de resumo (Rótulo, Valor, Unidade) | `broker-summary` |
| Tabela de medições (`table`), quando houver | `broker-table` |
| Um SVG por série, com título `label (unit)` | `broker-chart` |
| "Requisições de escrita bloqueadas: N" + lista | `blocked-writes` |

Aviso fixo na seção: "O Sondagem só observa: não envia ordens nem grava dados da página. Fora do horário de pregão não há cotações."

`scripts/ui-smoke.mjs` — passo 10 (pré-condição extra: `npm run sim -w backend` rodando): preencher a URL com `http://localhost:4300/`, desmarcar `scenario-load`, marcar `scenario-broker-streaming`, preencher `broker-priceSelector` com `#preco` e `broker-observeSeconds` com `10`, executar, esperar `Concluída` (até 120 s) e conferir `broker-summary`, pelo menos 1 `broker-chart` e `blocked-writes` visível.

## Risks / Trade-offs

- [Bloquear POST quebra aplicações que leem dados por POST (GraphQL, renovação de token)] → `allowWriteUrlPatterns`; o log avisa na primeira requisição bloqueada e o painel lista todas, para o usuário saber o que liberar.
- [Liberar um padrão amplo demais (ex.: `/api`) deixa passar escritas] → Responsabilidade do usuário; documentar que o padrão deve ser o mais específico possível.
- [Mensagens enviadas pela página por WebSocket não são bloqueadas] → Os cenários nunca clicam em ações de conta; aplicações que enviam ordens por WebSocket só o fazem por ação do usuário. Limitação documentada no README.
- [`context.route` desliga o cache HTTP do contexto e acrescenta alguns ms por requisição] → Afeta pouco as métricas de streaming (dados vêm por WebSocket); o README registra que tempos de rede com bloqueio ligado não são comparáveis aos sem bloqueio.
- [O MutationObserver no documento inteiro acrescenta custo à página medida] → Custo pequeno e constante entre execuções; números servem para comparar execuções entre si, não como valor absoluto.
- [Coleta de lixo forçada a cada amostra interfere na página] → Janelas de coleta excluídas das tarefas longas e dos quadros (`suspend`/`resume`); intervalo mínimo de 2 s.
- [Em modo sem interface, `requestAnimationFrame` pode não refletir a taxa real de tela] → README recomenda `SONDAGEM_HEADLESS=false` para medir quadros com fidelidade.
- [Fora do pregão não há cotações] → Erro claro em `waitFirstQuote`; simulador disponível.
- [Mudança de layout quebra seletores] → Erros citam o seletor; limitação do documento-fonte.
- [Listas internas têm teto de 20 000 itens] → Com mais de ~66 atualizações/s por 5 min as contagens saturam; documentado.
- [`browser.startTracing` só existe no Chromium e gera dezenas de MB em memória] → Limitado a 30 s, opcional e desligado por padrão.

## Migration Plan

Só acréscimos. Execuções antigas não têm `blockedWrites`; o frontend trata como ausente. `ctx.newContext` vira assíncrono, o que é compatível com os cenários existentes (já usam `await`). Para desfazer: remover os quatro cenários do registro e a chamada a `installWriteGuard`.

## Open Questions

- Quais padrões de `allowWriteUrlPatterns` o home broker real vai exigir? Só dá para saber rodando contra ele; não muda o código.
- O limite de 33 ms para quadro perdido assume tela de 60 Hz; em monitores de taxa maior o número continua válido, mas menos sensível.
