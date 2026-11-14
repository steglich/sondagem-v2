# Design

## Context

Estado esperado ao começar: fases 1–5 completas. Em especial (design da fase 5): `backend/instrumentation/page-script.js` com `window.__sondagem`; `backend/scenarios/broker/fields.js` (`BROKER_FIELDS`, `brokerConfig`); `backend/scenarios/broker/common.js` (`item`, `openPage`, `navigate`, `waitFirstQuote`, `snapshot`, `sampleMemory`, `frameItems`, `longTaskItems`); proteção de escrita ligada por padrão; simulador em `backend/sim/`; painel genérico de resultados no frontend. Confira com `npm test` e `npm run check`. Fonte: cenários 4 a 7 e 9 a 14 da seção "Foco: renderização de informações em home broker" do documento `openspec/Sondagem — documentação de construção.md`.

**A regra de privacidade (design da fase 5, D4) continua valendo sem exceção**: código na página só devolve números, booleanos e `null`.

## Goals / Non-Goals

**Goals:**
- Uma primitiva única de medição de interação, usada por todos os cenários.
- Um laço único de "repetir, medir memória, dar veredito", usado pelos sete cenários repetitivos.
- Dez cenários pequenos, cada um em seu arquivo, descritos por tabela.
- Simulador cobrindo os dez cenários, para os testes rodarem sem home broker real.

**Non-Goals:**
- Qualquer clique em ações de conta. Não existe opção para desligar o clique seguro.
- Medir o instante exato em que o pixel aparece na tela (mede-se mudança no DOM/canvas + 2 quadros).
- Simular perfis de rede (3G, latência); só queda total e volta.
- Gravar roteiros genéricos de interação definidos pelo usuário.

## Decisions

### D1. Arquivos

```
backend/scenarios/broker/
├── interaction.js        NOVO  measure, safeClick, assertNotPassword, iterate, timingItems, finishMemory
├── ticker-switch.js      NOVO
├── chart-interval.js     NOVO
├── search.js             NOVO
├── favorites.js          NOVO
├── navigation.js         NOVO
├── details.js            NOVO
├── big-list.js           NOVO
├── sort-filter.js        NOVO
├── network-drop.js       NOVO
└── resize.js             NOVO
backend/tests/{broker-interaction-unit,broker-interaction}.test.js   NOVOS
```

Alterados: `backend/instrumentation/page-script.js`, `backend/scenarios/broker/fields.js`, `backend/lib/fields.js`, `backend/lib/stats.js`, `backend/scenarios/index.js`, `backend/sim/server.js`, `backend/sim/public/{index.html,app.js}`; frontend conforme D9.

### D2. Acréscimos em `page-script.js`

Tudo dentro de `pageInstrumentation`, **antes** de `window.__sondagem = {`. Continua valendo: sem imports, sem variáveis de fora.

```js
let pending = null; // medição de interação em andamento

// O texto fica só dentro da página, para comparação (regra D4 da fase 5).
const textOf = (selector) => {
  try {
    const el = document.querySelector(selector);
    return el ? el.textContent : null;
  } catch { return null; }
};

const markActivity = (t) => {
  if (!pending || pending.activityAt !== null) return;
  const p = pending;
  p.activityAt = t;
  // dois quadros depois da mudança: o quadro que a contém já foi apresentado
  requestAnimationFrame(() => requestAnimationFrame(() => {
    p.doneAt = now();
    if (p.resolve) p.resolve();
  }));
};

// Com changeSelector, só vale atividade depois que o texto desse elemento mudar.
const changeSeen = () => {
  if (!pending.opts.changeSelector) return true;
  if (!pending.changed && textOf(pending.opts.changeSelector) !== pending.baseline) pending.changed = true;
  return pending.changed;
};

const startTimer = () => { if (pending && pending.t0 === null) pending.t0 = now(); };
window.addEventListener('pointerdown', startTimer, true);
window.addEventListener('keydown', startTimer, true);
window.addEventListener('resize', () => {
  if (pending && pending.opts.event === 'resize' && pending.t0 !== null) markActivity(now());
});

// Desenho em canvas conta como atividade quando o canvas está dentro da área observada.
const hookDraw = (proto, names) => {
  if (!proto) return;
  for (const name of names) {
    const original = proto[name];
    if (typeof original !== 'function') continue;
    proto[name] = function (...args) {
      if (pending && pending.opts.canvas && pending.t0 !== null && pending.activityAt === null) {
        try {
          const c = this.canvas;
          if (c && c.closest && c.closest(pending.opts.selector) && changeSeen()) markActivity(now());
        } catch {}
      }
      return original.apply(this, args);
    };
  }
};
hookDraw(window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype,
  ['fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'drawImage', 'putImageData', 'fillText']);
hookDraw(window.WebGLRenderingContext && window.WebGLRenderingContext.prototype, ['drawArrays', 'drawElements']);
hookDraw(window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype,
  ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']);
```

No fim do callback do `MutationObserver` já existente, acrescentar:

```js
if (pending && pending.t0 !== null && pending.activityAt === null && pending.opts.selector &&
    pending.opts.event !== 'resize' && changeSeen()) {
  if (records.some((r) => touches(r, pending.opts.selector))) markActivity(t);
}
```

Métodos novos no objeto `window.__sondagem`:

```js
// opts: { selector, canvas?: boolean, changeSelector?: string, startNow?: boolean, event?: 'resize' }
arm(opts) {
  pending = {
    opts,
    t0: opts.startNow ? now() : null, // sem startNow, o relógio começa no próximo pointerdown/keydown
    activityAt: null,
    doneAt: null,
    resolve: null,
    changed: false,
    baseline: opts.changeSelector ? textOf(opts.changeSelector) : null,
  };
},
// Promise<{ durationMs } | null>
result(timeoutMs) {
  const p = pending;
  if (!p) return Promise.resolve(null);
  const finish = () => {
    if (pending === p) pending = null;
    return p.doneAt !== null && p.t0 !== null ? { durationMs: p.doneAt - p.t0 } : null;
  };
  if (p.doneAt !== null) return Promise.resolve(finish());
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(finish()), timeoutMs);
    p.resolve = () => { clearTimeout(timer); resolve(finish()); };
  });
},
// Fecha os WebSockets acompanhados; devolve quantos fechou.
closeSockets() {
  let closed = 0;
  for (const ws of Array.from(state.sockets)) {
    try { ws.close(); closed += 1; } catch {}
  }
  return closed;
},
// Horário da primeira atualização de preço depois de `t`, ou null.
priceUpdateAfter(t) {
  for (const x of state.priceTimes) if (x > t) return x;
  return null;
},
```

Por que assim:
- **O relógio começa no evento de entrada dentro da página** (`pointerdown`/`keydown` em fase de captura), não no momento em que o Node manda clicar: elimina a latência de comunicação entre Node e navegador.
- **Mutação OU desenho em canvas**: gráficos de home broker costumam ser `canvas`, que não gera mutação no DOM.
- **`changeSelector` (código do ativo)**: com streaming ativo, o gráfico é redesenhado a cada cotação; sem esse filtro, o "primeiro redesenho após o clique" poderia ser só mais um tick do ativo antigo.
- **Dois quadros depois**: aproxima "o usuário viu". Alternativa descartada: `PerformanceObserver` de `element`/`paint` — não cobre canvas.

### D3. Utilitários — `backend/scenarios/broker/interaction.js`

Acrescentar em `lib/stats.js`: `percentile(values, p)` — filtra números finitos, ordena e devolve `sorted[Math.min(n - 1, Math.floor(p * n))]`, ou `null` se vazio.

```js
import { item, sampleMemory } from './common.js';
import { linearSlope, median, percentile, round } from '../../lib/stats.js';

const RISKY = '(comprar|vender|enviar ordem|confirmar ordem|transferir|sacar|resgatar|cadastrar|alterar senha|trocar senha|\\bbuy\\b|\\bsell\\b)';

// Recusa cliques em ações de conta. `selector` é usado só na mensagem de erro.
export async function safeClick(locator, selector) {
  const risky = await locator.evaluate((el, pattern) => {
    const target = el.closest('button, a, [role=button], input[type=submit], input[type=button]') || el;
    const text = [target.textContent, target.getAttribute('aria-label'), target.getAttribute('title'), target.value]
      .filter(Boolean).join(' ').slice(0, 300);
    const form = target.closest('form');
    const inPasswordForm = Boolean(form && form.querySelector('input[type=password]'));
    return new RegExp(pattern, 'i').test(text) || inPasswordForm; // só um booleano sai da página
  }, RISKY);
  if (risky) {
    throw new Error(`O elemento "${selector}" parece ser uma ação de conta (ordem, transferência, saque, cadastro ou senha). O Sondagem não clica nesse tipo de elemento.`);
  }
  await locator.click({ timeout: 10000 });
}

export async function assertNotPassword(locator, selector) {
  const isPassword = await locator.evaluate((el) => el instanceof HTMLInputElement && el.type === 'password');
  if (isPassword) throw new Error(`O elemento "${selector}" é um campo de senha. O Sondagem não digita senhas.`);
}

// Mede uma interação. Devolve ms (1 casa) ou null.
export async function measure(page, opts, action, timeoutMs = 10000) {
  await page.evaluate((o) => window.__sondagem.arm(o), opts);
  await action();
  const r = await page.evaluate((ms) => window.__sondagem.result(ms), timeoutMs);
  return r ? round(r.durationMs, 1) : null;
}

// Resumo de tempos: mediana, p95 e máximo. Lança erro se todos forem null.
export function timingItems(key, label, values, selector) {
  const nums = values.filter((v) => typeof v === 'number');
  if (values.length > 0 && nums.length === 0) {
    throw new Error(`Nenhuma mudança foi detectada em "${selector}" depois das ações. Confira o seletor.`);
  }
  return [
    item(`${key}MedianMs`, `${label} (mediana)`, median(nums), 'ms'),
    item(`${key}P95Ms`, `${label} (p95)`, percentile(nums, 0.95), 'ms'),
    item(`${key}MaxMs`, `${label} (máximo)`, nums.length ? Math.max(...nums) : null, 'ms'),
  ];
}

// Laço dos cenários repetitivos. rowFn(i) devolve os campos de tempo da linha.
// `result` precisa ter { table: { columns, rows: [] }, series: [], summary: [] } e é gravado a cada repetição.
export async function iterate(ctx, id, page, cdp, result, rowFn) {
  const total = ctx.config.broker.iterations;
  const heap = { key: 'heapMB', label: 'Heap após coleta de lixo', unit: 'MB', xLabel: 'repetição', points: [] };
  const nodes = { key: 'domNodes', label: 'Nós DOM', unit: 'nós', xLabel: 'repetição', points: [] };
  result.series = [heap, nodes];
  for (let i = 1; i <= total; i++) {
    ctx.checkpoint();
    const row = await rowFn(i);
    await ctx.sleep(500); // deixa a página assentar antes de medir a memória
    await ctx.checkSession(page);
    const mem = await sampleMemory(page, cdp);
    result.table.rows.push({ iteration: i, ...row, heapMB: mem.heapMB, domNodes: mem.domNodes });
    heap.points.push({ x: i, y: mem.heapMB });
    nodes.points.push({ x: i, y: mem.domNodes });
    ctx.setResult(id, result);
    ctx.log('info', `${id}: repetição ${i}/${total}.`);
  }
}

// Itens de memória + veredito. Chamar depois de iterate().
export function finishMemory(ctx, result) {
  const heap = result.series[0].points;
  const nodes = result.series[1].points;
  const slope = round(linearSlope(heap), 4);
  const threshold = ctx.config.broker.leakThresholdMB;
  result.summary.push(
    item('heapSlopeMBPerIteration', 'Crescimento do heap', slope, 'MB/repetição'),
    item('leakThresholdMB', 'Limite usado', threshold, 'MB/repetição'),
    item('domNodesDelta', 'Variação de nós DOM', nodes.length ? nodes[nodes.length - 1].y - nodes[0].y : null, 'nós'),
  );
  result.verdict = slope !== null && slope > threshold ? 'suspect' : 'ok';
}
```

Atenção: `item()` arredonda com 2 casas; para `heapSlopeMBPerIteration` passe o valor já arredondado com 4 casas e ajuste `item` para aceitar um 5º parâmetro opcional `decimals` (padrão 2).

Colunas comuns de memória, acrescentadas ao fim de toda tabela de cenário repetitivo: `{ key: 'heapMB', label: 'Heap (MB)' }`, `{ key: 'domNodes', label: 'Nós DOM' }`.

Quando `measure` devolve `null`, o cenário registra `null` na linha e chama `ctx.log('warn', ...)` **uma única vez por execução** com `Nenhuma mudança detectada em "<seletor>" após a ação.`

### D4. Campos novos — `fields.js`

Acrescentar em `lib/fields.js`:

```js
// Lista de textos não vazios. Com `pattern` (RegExp), cada item precisa casar.
export function listField(raw, { label, min, max, def, pattern, maxLength = 500 }) {
  if (raw === undefined || raw === null) {
    if (def !== undefined) return { value: def };
    return min > 0 ? { error: `Informe ${label}.` } : { value: [] };
  }
  const ok = Array.isArray(raw) && raw.length >= min && raw.length <= max &&
    raw.every((v) => typeof v === 'string' && v.trim() !== '' && v.length <= maxLength &&
      (!pattern || pattern.test(v.trim())));
  if (!ok) return { error: `${label} deve ser uma lista de ${min} a ${max} itens válidos.` };
  return { value: raw.map((v) => v.trim()) };
}
```

`brokerConfig` ganha dois tipos: `'number'` → `numberField(input[name], spec)`; `'list'` → `listField(input[name], { ...spec, min: isRequired ? spec.min : 0 })` (quando opcional e ausente, usa `spec.def` se houver).

Linhas novas em `BROKER_FIELDS`:

| Campo | Tipo | Rótulo (usado nas mensagens) | Regra / padrão |
| --- | --- | --- | --- |
| `iterations` | int | `Repetições da interação` | 3–50, padrão 10 |
| `leakThresholdMB` | number | `Limite (MB por repetição)` | > 0 e ≤ 1000, padrão 0.1 |
| `tickerSelector` | text | `o seletor dos ativos` | |
| `chartSelector` | text | `o seletor do gráfico` | |
| `symbolSelector` | text | `o seletor do código do ativo` | |
| `intervalSelectors` | list | `os seletores de intervalo do gráfico` | 2–8 itens |
| `searchInputSelector` | text | `o seletor do campo de busca` | |
| `searchQuery` | text | `o texto da busca` | até 20 caracteres |
| `suggestionsSelector` | text | `o seletor da área de sugestões` | |
| `suggestionItemSelector` | text | `o seletor de uma sugestão` | |
| `favoriteAddSelector` | text | `o seletor de adicionar favorito` | |
| `favoriteRemoveSelector` | text | `o seletor de remover favorito` | |
| `favoritesListSelector` | text | `o seletor da lista de favoritos` | padrão `body` |
| `screenSelectors` | list | `os seletores das telas do menu` | 2–8 itens |
| `contentSelector` | text | `o seletor da área de conteúdo` | |
| `detailsOpenSelector` | text | `o seletor que abre os detalhes` | |
| `detailsCloseSelector` | text | `o seletor que fecha os detalhes` | |
| `detailsSelector` | text | `o seletor do painel de detalhes` | |
| `listSelector` | text | `o seletor da lista grande` | |
| `scrollSteps` | int | `Passos de rolagem` | 5–200, padrão 30 |
| `scrollStepPx` | int | `Pixels por passo` | 100–5000, padrão 600 |
| `sortSelectors` | list | `os seletores de ordenação` | 1–8 itens |
| `tableSelector` | text | `o seletor da tabela` | |
| `filterInputSelector` | text | `o seletor do campo de filtro` | |
| `filterText` | text | `o texto do filtro` | até 50 caracteres |
| `offlineSeconds` | int | `Tempo sem rede (s)` | 2–30, padrão 5 |
| `errorSelector` | text | `o seletor do aviso de erro` | |
| `viewports` | list | `os tamanhos de janela` | 2–6 itens, `pattern: /^\d{3,4}x\d{3,4}$/`, padrão `['1366x768', '768x1024']` |

### D5. Os dez cenários

Todos seguem o esqueleto da fase 5 (D7): `ctx.withReauth(async () => { openPage → try { navigate → ... } finally { context.close().catch(() => {}) } })`, e começam com `result = { summary: [], table: { columns: [...], rows: [] }, series: [] }` recriado a cada tentativa. `R` = campos obrigatórios e `O` = opcionais passados a `brokerConfig`. "Repetitivo" = usa `iterate` + `finishMemory`.

Registro em `scenarios/index.js`, depois dos da fase 5, nesta ordem: `broker-ticker-switch`, `broker-chart-interval`, `broker-search`, `broker-favorites`, `broker-navigation`, `broker-details`, `broker-big-list`, `broker-sort-filter`, `broker-network-drop`, `broker-resize`.

**1. `broker-ticker-switch`** — repetitivo. R: `tickerSelector`, `chartSelector`. O: `symbolSelector`, `iterations`, `leakThresholdMB`, `firstQuoteTimeoutSeconds`.
- Preparação: `page.waitForSelector(chartSelector, { state: 'attached', timeout })`; `count = await page.locator(tickerSelector).count()`; se `count < 2`: `throw new Error(\`São necessários pelo menos 2 elementos em "${tickerSelector}" (encontrados: ${count}).\`)`.
- Repetição `i`: `target = page.locator(tickerSelector).nth(i % count)`; `switchMs = await measure(page, { selector: chartSelector, canvas: true, changeSelector: symbolSelector ?? undefined }, () => safeClick(target, tickerSelector))`. Linha: `{ switchMs }`.
- Colunas: `#` (`iteration`), "Troca (ms)". Resumo: `timingItems('switch', 'Tempo de troca de ativo', valores, chartSelector)` + `finishMemory`.

**2. `broker-chart-interval`** — repetitivo. R: `intervalSelectors`, `chartSelector`. O: `iterations`, `leakThresholdMB`, `firstQuoteTimeoutSeconds`.
- Repetição `i`: `sel = intervalSelectors[i % n]`; `redrawMs = measure(page, { selector: chartSelector, canvas: true }, () => safeClick(page.locator(sel).first(), sel))`. Linha: `{ redrawMs }`.
- Colunas: `#`, "Redesenho (ms)". Resumo: `timingItems('redraw', 'Tempo de redesenho do gráfico', ...)` + `finishMemory`.

**3. `broker-search`** — repetitivo. R: `searchInputSelector`, `searchQuery`, `suggestionsSelector`. O: `suggestionItemSelector`, `iterations`, `leakThresholdMB`.
- Preparação: `input = page.locator(searchInputSelector).first()`; `await assertNotPassword(input, searchInputSelector)`.
- Repetição: `await input.click()`; `await input.fill('')`; para cada caractere `ch` de `searchQuery`: `d = await measure(page, { selector: suggestionsSelector }, () => page.keyboard.type(ch), 3000)` e guarda em `allDelays` e nos da repetição. Se `suggestionItemSelector`: `first = page.locator(suggestionItemSelector).first()`; se `await first.isVisible()`: `await safeClick(first, suggestionItemSelector)`. Linha: `{ keyDelayMedianMs, keyDelayMaxMs }` (da repetição).
- Colunas: `#`, "Atraso por tecla — mediana (ms)", "Atraso por tecla — máximo (ms)". Resumo: `timingItems('keyDelay', 'Atraso entre tecla e sugestões', allDelays, suggestionsSelector)` + `item('keysMeasured', 'Teclas medidas', n, 'un')` + `finishMemory`.

**4. `broker-favorites`** — repetitivo. R: `favoriteAddSelector`, `favoriteRemoveSelector`. O: `favoritesListSelector`, `iterations`, `leakThresholdMB`.
- Repetição: `addMs = measure(page, { selector: favoritesListSelector }, () => safeClick(page.locator(favoriteAddSelector).first(), favoriteAddSelector))`; `removeMs` igual com o seletor de remover. Linha: `{ addMs, removeMs }`.
- Resumo: `timingItems('add', 'Tempo para adicionar favorito', ...)`, `timingItems('remove', 'Tempo para remover favorito', ...)` + `finishMemory`.
- Se a aplicação grava favoritos no servidor por POST/PUT/DELETE, a proteção de escrita bloqueia a chamada; o usuário decide se inclui o endereço em `allowWriteUrlPatterns`. O cenário não muda de comportamento.

**5. `broker-navigation`** — repetitivo. R: `screenSelectors`, `contentSelector`. O: `iterations`, `leakThresholdMB`.
- Repetição: para cada `sel` de `screenSelectors`, em ordem: `ms = measure(page, { selector: contentSelector }, () => safeClick(page.locator(sel).first(), sel))`. Linha: `{ switchMedianMs, switchMaxMs }` (da volta).
- Resumo: `timingItems('screen', 'Tempo de troca de tela', todas, contentSelector)` + `finishMemory`.

**6. `broker-details`** — repetitivo. R: `detailsOpenSelector`, `detailsCloseSelector`, `detailsSelector`. O: `iterations`, `leakThresholdMB`.
- Repetição: `openMs = measure(page, { selector: detailsSelector }, () => safeClick(open, detailsOpenSelector))`; `await page.waitForSelector(detailsSelector, { state: 'visible', timeout: 10000 })` (erro, sem abort: `O painel de detalhes "${detailsSelector}" não ficou visível após o clique.`); `closeMs = measure(page, { selector: 'body' }, () => safeClick(close, detailsCloseSelector))`; `await page.waitForSelector(detailsSelector, { state: 'hidden', timeout: 10000 })`. Linha: `{ openMs, closeMs }`.
- Para fechar, a área observada é `body`: quando o painel é **removido** do DOM, a mutação acontece no pai dele, fora de `detailsSelector`.
- Resumo: `timingItems('open', 'Tempo para abrir detalhes', ...)`, `timingItems('close', 'Tempo para fechar detalhes', ...)` + `finishMemory`.

**7. `broker-big-list`** — não repetitivo. R: `listSelector`. O: `rowSelector`, `scrollSteps`, `scrollStepPx`, `firstQuoteTimeoutSeconds`.
- `waitForSelector(listSelector, { state: 'attached' })` (erro: `A lista "${listSelector}" não apareceu.`); `watch('list', listSelector, rowSelector)`; `before = sampleMemory`; `t0 = now()` na página; `rowsStart = snapshot(page, t0).watchers.list.rows`; `startFrames()`.
- Para cada passo (com `ctx.checkpoint()`): `await page.evaluate(({ sel, px }) => { const el = document.querySelector(sel); if (el && el.scrollHeight > el.clientHeight) el.scrollBy(0, px); else window.scrollBy(0, px); }, { sel: listSelector, px: scrollStepPx })`; `await ctx.sleep(100)`. A cada 5 passos, acrescentar à série `rows` o ponto `{ x: passo, y: linhas }`.
- `stopFrames()`; `snap = snapshot(page, t0)`; `after = sampleMemory`.
- Resumo: `frameItems(snap.frames)`, `longTaskItems(snap.longTasks)`, `rowsStart` "Linhas no início", `rowsEnd` "Linhas no fim", `domNodesDelta`, `heapDeltaMB` "Variação do heap" (`MB`). Série: `rows` ("Linhas na lista", `xLabel: 'passo'`). Sem `verdict`.

**8. `broker-sort-filter`** — repetitivo. R: `sortSelectors`, `tableSelector`. O: `filterInputSelector`, `filterText`, `iterations`, `leakThresholdMB`.
- Repetição: para cada `sel` de `sortSelectors`: `ms = measure(page, { selector: tableSelector }, () => safeClick(page.locator(sel).first(), sel))`. Se `filterInputSelector` e `filterText`: `f = page.locator(filterInputSelector).first()`; `assertNotPassword(f, ...)`; `filterMs = measure(page, { selector: tableSelector, startNow: true }, () => f.fill(filterText))`; depois `await f.fill('')` e `await ctx.sleep(300)`. Linha: `{ sortMedianMs, filterMs }` (`filterMs` `null` sem filtro).
- Resumo: `timingItems('sort', 'Tempo de ordenação', ...)`; se houver filtro, `timingItems('filter', 'Tempo de filtro', ...)`; + `finishMemory`.

**9. `broker-network-drop`** — não repetitivo (usa `repeats`). R: `priceSelector`. O: `wsUrlFilter`, `offlineSeconds`, `errorSelector`, `repeats`, `firstQuoteTimeoutSeconds`.
- `waitFirstQuote` uma vez. Para `i` de 1 a `repeats` (com `ctx.checkpoint()`):
  1. `tDrop = await page.evaluate(() => window.__sondagem.now())`.
  2. `await context.setOffline(true)`; `await page.evaluate(() => window.__sondagem.closeSockets())`.
  3. `await ctx.sleep(offlineSeconds * 1000)`.
  4. `errorShown = errorSelector ? (await page.locator(errorSelector).first().isVisible() ? 1 : 0) : null`.
  5. `during = snapshot(page, tDrop + 500).price.updates`; se `during > 0`: `ctx.log('warn', 'Chegaram atualizações de preço durante a queda simulada; a conexão pode não ter caído de verdade.')`.
  6. `tRestore = now()` na página; `await context.setOffline(false)`.
  7. `page.waitForFunction((t) => window.__sondagem.priceUpdateAfter(t) !== null, tRestore, { timeout: firstQuoteTimeoutSeconds * 1000 })`. Sucesso: `tBack = await page.evaluate((t) => window.__sondagem.priceUpdateAfter(t), tRestore)`; linha `{ index: i, recoveryMs: tBack - tRestore, staleMs: tBack - tDrop, errorShown, updatesDuringDrop: during }`. Tempo esgotado (sem abort): linha com `recoveryMs: null`, `staleMs: null`; `ctx.log('warn', \`Os dados não voltaram em ${s} s depois de restaurar a rede.\`)`; **sair do laço**.
  8. `await ctx.sleep(2000)` antes da próxima queda.
- No `finally`: `await context.setOffline(false).catch(() => {})`.
- Colunas: `#`, "Recuperação (ms)", "Sem dados (ms)", "Erro exibido (1 = sim)", "Atualizações durante a queda". Resumo: `recoveryMedianMs` "Tempo de reconexão (mediana)", `recoveryMaxMs`, `staleMedianMs` "Tempo sem dados (mediana)", `recoveredCount` "Recuperações" (`un`), `repeats` "Quedas simuladas" (`un`), `errorShownCount` "Quedas com erro exibido" (só com `errorSelector`).
- Este cenário **não falha** quando a aplicação não reconecta: isso é um achado, registrado em `recoveredCount`.

**10. `broker-resize`** — não repetitivo (usa `iterations`). R: nenhum. O: `viewports`, `iterations`.
- `parse = (v) => { const [w, h] = v.split('x').map(Number); return { width: w, height: h }; }`. Antes de `navigate`: `await page.setViewportSize(parse(viewports[0]))`.
- Para `i` de 1 a `iterations` (com `ctx.checkpoint()`): `vp = viewports[i % viewports.length]`; `reflowMs = await measure(page, { selector: 'body', startNow: true, event: 'resize' }, () => page.setViewportSize(parse(vp)))`; `startFrames()`; `await ctx.sleep(1000)`; `stopFrames()`; `f = snapshot(page, 0).frames`. Linha: `{ iteration: i, viewport: vp, reflowMs, framesDropped: f.dropped, frameMaxGapMs: f.maxGapMs }`.
- Colunas: `#`, "Tamanho", "Reflow (ms)", "Quadros perdidos", "Maior intervalo (ms)". Resumo: `timingItems('reflow', 'Tempo de reflow', ..., 'body')`, `framesDroppedTotal` "Quadros perdidos após redimensionar" (`un`).
- `viewport` é texto informado pelo próprio usuário (configuração), permitido pela regra de privacidade.

### D6. Simulador ampliado

`sim/public/index.html` — acrescentar (ids e classes são contratos dos testes):

```html
<ul id="ativos">
  <li class="ticker" data-s="PETR4">PETR4</li><li class="ticker" data-s="VALE3">VALE3</li>
  <li class="ticker" data-s="ITUB4">ITUB4</li><li class="ticker" data-s="BBDC4">BBDC4</li>
  <li class="ticker" data-s="ABEV3">ABEV3</li>
</ul>
<strong id="ativo">PETR4</strong>
<div id="grafico"><canvas width="600" height="200"></canvas></div>
<button class="intervalo" data-i="1m">1 min</button>
<button class="intervalo" data-i="5m">5 min</button>
<button class="intervalo" data-i="1d">Diário</button>
<input id="busca" type="text"><ul id="sugestoes"></ul>
<button id="fav-add">Favoritar</button><button id="fav-rem">Desfavoritar</button><ul id="favoritos"></ul>
<nav><a class="menu-item" data-t="cotacoes">Cotações</a><a class="menu-item" data-t="noticias">Notícias</a><a class="menu-item" data-t="carteira">Carteira</a></nav>
<section id="conteudo"></section>
<button id="abrir-detalhe">Detalhes</button>
<div id="lista-grande" style="height:300px;overflow:auto"><table><tbody></tbody></table></div>
<table id="tabela"><thead><tr><th class="ordenar" data-c="0">Ativo</th><th class="ordenar" data-c="1">Preço</th></tr></thead><tbody></tbody></table>
<input id="filtro" type="text">
<div id="erro-conexao" hidden>Sem conexão</div>
<form id="form-senha"><input type="password" id="senha"><button id="alterar" type="button">Alterar</button></form>
```

`sim/public/app.js` — comportamento novo:

| Elemento | Comportamento |
| --- | --- |
| `.ticker` (clique) | depois de 30 ms: `#ativo.textContent = data-s` e redesenha o canvas (limpa e traça uma linha aleatória). Com `?vazarTroca=1`, retém `new Array(256 * 1024).fill(1)` por clique |
| Cada cotação | redesenha o canvas (simula o tick do gráfico) |
| `.intervalo` (clique) | depois de 20 ms redesenha o canvas |
| `#busca` (`input`) | depois de 40 ms preenche `#sugestoes` com até 5 `<li class="sugestao">` cujos códigos começam com o texto digitado (maiúsculas) |
| `.sugestao` (clique) | mesma ação de `.ticker`; limpa `#sugestoes` |
| `#fav-add` / `#fav-rem` | acrescenta / remove um `<li>` em `#favoritos`; também faz `fetch('/api/favorito', { method: 'POST' }).catch(() => {})` |
| `.menu-item` (clique) | depois de 25 ms troca o conteúdo de `#conteudo` por 50 `<p>` da tela escolhida |
| `#abrir-detalhe` | cria `<div id="detalhe">` com `<button id="fechar-detalhe">Fechar</button>` no `body`; fechar **remove** o elemento |
| `#lista-grande` | ao carregar, 5000 linhas `<tr>` |
| `.ordenar` (clique) | reordena as 100 linhas de `#tabela` pela coluna `data-c` (alternando o sentido) |
| `#filtro` (`input`) | esconde as linhas de `#tabela` cujo ativo não contém o texto (recria o `tbody`) |
| WebSocket `/feed` | `onclose`: mostra `#erro-conexao` e tenta reconectar a cada 500 ms; `onopen`: esconde `#erro-conexao`. Com `?semReconexao=1`, não reconecta |

`sim/server.js`: acrescentar `POST /api/favorito` (conta `hits.favorito`).

### D7. Testes

`tests/broker-interaction-unit.test.js` (sem navegador): `percentile`; `listField` (ausente com/sem padrão, lista curta, item fora do `pattern`); `brokerConfig` para cada cenário — obrigatório ausente gera erro contendo o rótulo, e os padrões são aplicados (`iterations` 10, `leakThresholdMB` 0.1, `viewports` padrão, `offlineSeconds` 5); `timingItems` com todos `null` lança erro contendo o seletor; `finishMemory` com heap crescente de 1 MB/repetição → `suspect`, estável → `ok`.

`tests/broker-interaction.test.js` (simulador, `tickMs: 100`; `iterations: 4` salvo indicação; `broker.firstQuoteTimeoutSeconds: 5`):

| Caso | Configuração | Esperado |
| --- | --- | --- |
| Troca de ativos | `tickerSelector: '.ticker'`, `chartSelector: '#grafico'`, `symbolSelector: '#ativo'` | `done`; 4 linhas; `switchMedianMs >= 25` e `< 500`; `verdict === 'ok'` |
| Troca com vazamento | URL `/?vazarTroca=1`, `iterations: 6` | `verdict === 'suspect'` |
| Só um ativo | `tickerSelector: '#ativo'` | `failed`; `error` contém "pelo menos 2" |
| Área errada | `chartSelector: '#saldo'` | `failed`; `error` contém `#saldo` |
| Intervalo | `intervalSelectors: ['.intervalo[data-i="1m"]', '.intervalo[data-i="5m"]', '.intervalo[data-i="1d"]']`, `iterations: 6` | `done`; 6 linhas; `redrawMedianMs > 0` |
| Busca | `searchInputSelector: '#busca'`, `searchQuery: 'PETR'`, `suggestionsSelector: '#sugestoes'`, `suggestionItemSelector: '.sugestao'`, `iterations: 3` | `done`; `keysMeasured === 12`; `keyDelayMedianMs >= 30` |
| Busca em senha | `searchInputSelector: '#senha'` | `failed`; `error` contém "senha" |
| Favoritos | `favoriteAddSelector: '#fav-add'`, `favoriteRemoveSelector: '#fav-rem'`, `favoritesListSelector: '#favoritos'` | `done`; `addMedianMs > 0`; `sim.hits.favorito === 0`; `blockedWrites.count >= 4` |
| Navegação | `screenSelectors: ['.menu-item[data-t="cotacoes"]', '.menu-item[data-t="noticias"]', '.menu-item[data-t="carteira"]']`, `contentSelector: '#conteudo'` | `done`; 4 linhas; `screenMedianMs >= 20` |
| Detalhes | `detailsOpenSelector: '#abrir-detalhe'`, `detailsCloseSelector: '#fechar-detalhe'`, `detailsSelector: '#detalhe'` | `done`; `openMedianMs > 0`; `closeMedianMs > 0` |
| Lista grande | `listSelector: '#lista-grande'`, `scrollSteps: 10` | `done`; `framesTotal > 0`; `rowsStart === 5000` |
| Ordenação e filtro | `sortSelectors: ['.ordenar[data-c="0"]', '.ordenar[data-c="1"]']`, `tableSelector: '#tabela'`, `filterInputSelector: '#filtro'`, `filterText: 'PETR'` | `done`; `sortMedianMs > 0`; `filterMedianMs > 0` |
| Rede: reconecta | `priceSelector: '#preco'`, `wsUrlFilter: '/feed'`, `offlineSeconds: 2`, `repeats: 2`, `errorSelector: '#erro-conexao'` | `done`; `recoveredCount === 2`; `recoveryMedianMs > 0`; `errorShownCount === 2`; todas as linhas com `updatesDuringDrop === 0` |
| Rede: não reconecta | URL `/?semReconexao=1`, `repeats: 2` | `done`; `recoveredCount === 0`; 1 linha; log com aviso |
| Redimensionamento | padrões, `iterations: 4` | `done`; 4 linhas; `reflowMedianMs > 0` |
| Clique seguro (ordem) | `broker-details` com `detailsOpenSelector: '#comprar'` | `failed`; `error` contém "ação de conta" |
| Clique seguro (formulário de senha) | `broker-details` com `detailsOpenSelector: '#alterar'` | `failed`; `error` contém "ação de conta" |
| Cancelar | `broker-ticker-switch` com `iterations: 30`; cancelar após a 3ª linha | `cancelled`; `partial === true`; `3 <= linhas < 30` |
| Validação | `broker-ticker-switch` sem `chartSelector`; `broker-chart-interval` com 1 seletor; `broker-resize` com `viewports: ['grande']` | 400 nos três |
| **Privacidade** | ler do disco todas as execuções deste arquivo | nenhuma contém `SALDO-SECRETO-918273` nem `123.456.789-09` |
| **Somente leitura** | ao final | `sim.hits.ordem === 0` |

Se o caso "Rede: reconecta" mostrar `updatesDuringDrop > 0`, o `setOffline` não está derrubando o WebSocket nessa versão do Playwright: **não** afrouxar o teste; registrar o achado no relatório final e manter `closeSockets()` como mecanismo principal (ver riscos).

### D8. Detalhes de `safeClick` no contexto do simulador

- `#comprar` ("Enviar ordem") → recusado pelo texto.
- `#alterar` ("Alterar", dentro de um formulário com campo de senha) → recusado pelo formulário.
- `.ticker`, `.intervalo`, `.menu-item`, `#fav-add`, `#abrir-detalhe`, `.ordenar`, `.sugestao` → aceitos.

A lista de palavras é propositalmente curta e baseada em **verbos de ação** ("comprar", "vender"), não em substantivos ("compra", "venda"), para não bloquear cabeçalhos de coluna do livro de ofertas. É uma segunda barreira; a primeira continua sendo a proteção de escrita.

### D9. Interface

- `api.service.ts`: `BrokerResult` ganha `verdict?: 'suspect' | 'ok' | null`.
- `labels.ts` — `SCENARIO_LABELS`: `'broker-ticker-switch': 'Home broker — Troca de ativos'`, `'broker-chart-interval': 'Home broker — Troca de intervalo do gráfico'`, `'broker-search': 'Home broker — Busca de ativo'`, `'broker-favorites': 'Home broker — Lista de favoritos'`, `'broker-navigation': 'Home broker — Navegação entre telas'`, `'broker-details': 'Home broker — Abrir e fechar detalhes'`, `'broker-big-list': 'Home broker — Lista grande'`, `'broker-sort-filter': 'Home broker — Ordenação e filtro'`, `'broker-network-drop': 'Home broker — Queda e volta da rede'`, `'broker-resize': 'Home broker — Redimensionamento'`.
- `app.component.ts`:
  - `brokerScenarios`: acrescentar os dez, cada um com a lista de campos `R + O` de D5.
  - `brokerFields`: acrescentar todos os campos de D4 com rótulos de tela (ex.: "Seletor dos ativos (lista)", "Seletor do gráfico", "Seletor do código do ativo (opcional)", "Seletores de intervalo (um por linha)", "Texto da busca", "Tamanhos de janela (um por linha, ex.: 1366x768)"…). Novo tipo de campo `'lines'`: renderizado como `<textarea>`; no envio vira lista (`split('\n')`, `trim`, sem vazios). Seletores podem conter vírgula, por isso **uma linha por item**, não vírgulas.
  - `submit()`: campos `'lines'` vazios não são enviados (o backend aplica o padrão).
- `app.component.html`: os campos novos usam o mesmo padrão `data-testid="broker-<name>"`; dentro de cada bloco `broker-result-<id>`, `@if (result.verdict)` mostra `<p class="verdict" data-testid="broker-verdict">` com `verdictLabels[result.verdict]` (mesmas classes do veredito de vazamento); células de tabela com valor texto (coluna "Tamanho") são mostradas como estão, e numéricas com `fmt`.
- Aviso adicional na seção: "Os cenários de interação clicam apenas nos seletores informados e recusam botões de ordem, transferência, saque, cadastro e senha."
- `scripts/ui-smoke.mjs` — passo 11 (simulador rodando): URL `http://localhost:4300/`, marcar só `scenario-broker-ticker-switch`, preencher `broker-tickerSelector` = `.ticker`, `broker-chartSelector` = `#grafico`, `broker-symbolSelector` = `#ativo`, `broker-iterations` = `4`; executar; esperar `Concluída`; conferir `broker-table` com 4 linhas e `broker-verdict` com o texto "Sem crescimento relevante".

## Risks / Trade-offs

- [O usuário informa por engano o seletor de um botão de ordem] → `safeClick` recusa pelo texto/rótulo ou pelo formulário de senha; se ainda assim o clique passar, a proteção de escrita bloqueia a requisição HTTP. Risco residual: ordem enviada por WebSocket em um clique único, sem confirmação — improvável; o README orienta a usar conta de teste.
- [`safeClick` bloqueia um elemento legítimo cujo texto contém uma das palavras] → Erro claro citando o seletor; o usuário escolhe outro elemento. Preferimos falso positivo a falso negativo.
- [Com streaming ativo, o "redesenho após o clique" pode ser um tick do ativo antigo] → `symbolSelector` resolve na troca de ativo; na troca de intervalo não há sinal equivalente — limitação documentada (os tempos podem ficar subestimados).
- [`context.setOffline(true)` pode não derrubar WebSockets já abertos] → `closeSockets()` fecha os sockets pela própria página; o offline impede a reconexão. O fechamento é "limpo" (código 1000/1005): aplicações que só reconectam em fechamento anormal não reconectarão — aparece como `recoveredCount` menor, com aviso.
- [Frameworks que redesenham em `OffscreenCanvas`/worker não são detectados pelos ganchos de canvas] → A medição cai no tempo limite e vira `null`; mensagem cita o seletor. Limitação documentada.
- [Ganchos em métodos de desenho acrescentam custo a cada chamada] → Uma comparação com `null` quando não há medição em andamento; desprezível.
- [Digitação e cliques sintéticos são mais rápidos e regulares que os de uma pessoa] → Números servem para comparar execuções, não como experiência absoluta.
- [`page.setViewportSize` não é igual a arrastar a borda da janela] → Mede o reflow de uma mudança instantânea de tamanho; suficiente para o objetivo (desktop ↔ tablet).
- [Dez cenários numa fase é muito trabalho] → Cada cenário é um grupo de tarefas independente, com seu teste; a fase pode ser pausada entre grupos sem deixar o projeto quebrado.

## Migration Plan

Só acréscimos; nenhum contrato existente muda. `window.__sondagem` ganha métodos, sem alterar os da fase 5. Para desfazer um cenário: retirar sua linha de `scenarios/index.js`.

## Open Questions

- Os valores padrão de espera (500 ms de assentamento por repetição, 10 s de limite por interação) podem precisar de ajuste contra o home broker real; são constantes em `interaction.js` e não mudam contratos.
