// Utilitários dos cenários de interação: medição, clique seguro, laço repetitivo e veredito.
// Regra de privacidade (fase 5, D4): o que sai da página é só número ou booleano.
import { item, navigate, openPage, sampleMemory } from './common.js';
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
    item('heapSlopeMBPerIteration', 'Crescimento do heap', slope, 'MB/repetição', 4),
    item('leakThresholdMB', 'Limite usado', threshold, 'MB/repetição'),
    item('domNodesDelta', 'Variação de nós DOM', nodes.length ? nodes[nodes.length - 1].y - nodes[0].y : null, 'nós'),
  );
  result.verdict = slope !== null && slope > threshold ? 'suspect' : 'ok';
}

// Colunas de memória acrescentadas ao fim da tabela de todo cenário repetitivo.
export const MEM_COLUMNS = [{ key: 'heapMB', label: 'Heap (MB)' }, { key: 'domNodes', label: 'Nós DOM' }];

// Quando uma medição dá null, avisa no log uma única vez por execução.
const warnedRuns = new WeakSet();
export function noteNull(ctx, value, selector) {
  if (value !== null || warnedRuns.has(ctx.run)) return;
  warnedRuns.add(ctx.run);
  ctx.log('warn', `Nenhuma mudança detectada em "${selector}" após a ação.`);
}

// Espera um elemento existir no DOM; mensagem própria em caso de tempo esgotado (sem cancelamento).
export async function waitAttached(ctx, page, selector, timeoutSeconds, message) {
  try {
    await page.waitForSelector(selector, { state: 'attached', timeout: timeoutSeconds * 1000 });
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    throw new Error(message);
  }
}

// Esqueleto dos cenários: contexto instrumentado, navegação e fechamento garantido.
export async function withPage(ctx, fn) {
  return ctx.withReauth(async () => {
    const { context, page, cdp } = await openPage(ctx);
    try {
      await navigate(ctx, page);
      return await fn({ context, page, cdp });
    } finally {
      await context.close().catch(() => {});
    }
  });
}
