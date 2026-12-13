// Teste de fumaça da interface. Pré-condição: `npm run dev` rodando (API em 3000, interface em 4200).
import { chromium } from 'playwright';

const UI_URL = 'http://localhost:4200/#/execucoes';
let browser;

function fail(message) {
  console.error(`FALHOU: ${message}`);
  return browser?.close().finally(() => process.exit(1)) ?? process.exit(1);
}

async function main() {
  browser = await chromium.launch();
  const page = await browser.newPage();
  const tid = (id) => page.locator(`[data-testid=${id}]`);

  try {
    await page.goto(UI_URL, { waitUntil: 'load', timeout: 30000 });
  } catch {
    return fail(`não foi possível abrir ${UI_URL}. O "npm run dev" está rodando?`);
  }

  if ((await tid('submit').count()) !== 1) return fail('botão Executar não encontrado.');

  // Pedido recusado: nenhum teste marcado.
  await tid('url').fill('http://localhost:4200/');
  await tid('scenario-load').uncheck();
  await tid('submit').click();
  try {
    await tid('error').waitFor({ timeout: 10000 });
  } catch {
    return fail('a mensagem de erro não apareceu ao executar sem testes.');
  }
  if (!(await tid('error').innerText()).trim()) return fail('a mensagem de erro está vazia.');
  await tid('scenario-load').check();

  // Execução de carregamento.
  await tid('url').fill('http://localhost:4200/');
  await tid('load-repeats').fill('2');
  await tid('submit').click();
  try {
    await page.waitForFunction(
      () => document.querySelector('[data-testid=status]')?.textContent?.trim() === 'Concluída',
      null,
      { timeout: 90000 },
    );
  } catch {
    const status = await tid('status').innerText().catch(() => '(sem painel)');
    return fail(`a execução não chegou a "Concluída" em 90 s (status: ${status}).`);
  }

  const loadRows = await tid('load-row').count();
  if (loadRows !== 2) return fail(`esperava 2 linhas de medição, encontrei ${loadRows}.`);
  if ((await tid('load-median').count()) !== 1) return fail('linha de mediana não encontrada.');
  if ((await page.locator('[data-testid=log] li').count()) < 1) return fail('log vazio.');
  if ((await tid('history-item').count()) < 1) return fail('histórico vazio.');

  // Abrir pelo histórico.
  await tid('history-item').first().click();
  await page.waitForTimeout(1500);
  if (!(await tid('panel').isVisible())) return fail('o painel sumiu após clicar no histórico.');
  const status = (await tid('status').innerText()).trim();
  if (status !== 'Concluída') return fail(`após abrir pelo histórico o status é "${status}".`);

  const waitStatus = (text, timeout) => page.waitForFunction(
    (t) => document.querySelector('[data-testid=status]')?.textContent?.trim() === t,
    text,
    { timeout },
  );

  // Cancelamento.
  await tid('url').fill('http://localhost:4200/');
  await tid('load-repeats').fill('10');
  await tid('submit').click();
  try {
    await waitStatus('Executando', 30000);
  } catch {
    return fail('a execução de 10 repetições não chegou a "Executando".');
  }
  await tid('cancel').click();
  try {
    await waitStatus('Cancelada', 30000);
  } catch {
    return fail('a execução não chegou a "Cancelada" depois de clicar em Cancelar.');
  }
  if ((await tid('cancel').count()) !== 0) return fail('o botão Cancelar continua visível.');

  // Comparação.
  await tid('load-repeats').fill('2');
  await tid('submit').click();
  try {
    await waitStatus('Concluída', 90000);
  } catch {
    return fail('a execução para comparar não chegou a "Concluída".');
  }
  await page.waitForTimeout(1000); // o histórico é recarregado ao fim do acompanhamento
  if ((await tid('compare-check').count()) < 2) return fail('menos de 2 execuções concluídas no histórico.');
  await tid('compare-check').nth(0).check();
  await tid('compare-check').nth(1).check();
  await tid('compare').click();
  try {
    await tid('compare-panel').waitFor({ timeout: 10000 });
  } catch {
    return fail('o painel de comparação não apareceu.');
  }
  if ((await tid('compare-load').count()) !== 1) return fail('tabela de comparação do carregamento não encontrada.');
  const warnings = await tid('compare-warning').count();
  if (warnings !== 0) return fail(`a comparação mostrou ${warnings} aviso(s), esperava nenhum.`);

  // Home broker (pré-condição extra: `npm run sim -w extension` rodando).
  await tid('url').fill('http://localhost:4300/');
  await tid('scenario-load').uncheck();
  await tid('scenario-broker-streaming').check();
  await tid('broker-priceSelector').fill('#preco');
  await tid('broker-observeSeconds').fill('10');
  await tid('submit').click();
  try {
    // Espera o painel trocar para a nova execução antes de olhar o status.
    await page.waitForFunction(
      () => document.querySelector('[data-testid=panel] .url')?.textContent?.includes('localhost:4300'),
      null,
      { timeout: 15000 },
    );
    await waitStatus('Concluída', 120000);
  } catch {
    const s = await tid('status').innerText().catch(() => '(sem painel)');
    return fail(`a execução de streaming não chegou a "Concluída" (status: ${s}). O simulador está no ar?`);
  }
  if ((await tid('broker-summary').count()) < 1) return fail('resumo do home broker não encontrado.');
  if ((await tid('broker-chart').count()) < 1) return fail('nenhum gráfico do home broker.');
  if (!(await tid('blocked-writes').isVisible())) return fail('a lista de requisições bloqueadas não apareceu.');

  // Troca de ativos (simulador no ar). A URL muda para o painel poder ser reconhecido.
  await tid('url').fill('http://localhost:4300/?troca=1');
  await tid('scenario-broker-streaming').uncheck();
  await tid('scenario-broker-ticker-switch').check();
  await tid('broker-tickerSelector').fill('.ticker');
  await tid('broker-chartSelector').fill('#grafico');
  await tid('broker-symbolSelector').fill('#ativo');
  await tid('broker-iterations').fill('4');
  await tid('submit').click();
  try {
    await page.waitForFunction(
      () => document.querySelector('[data-testid=panel] .url')?.textContent?.includes('troca=1'),
      null,
      { timeout: 15000 },
    );
    await waitStatus('Concluída', 120000);
  } catch {
    const s = await tid('status').innerText().catch(() => '(sem painel)');
    return fail(`a troca de ativos não chegou a "Concluída" (status: ${s}).`);
  }
  const tickerRows = await page.locator('[data-testid=broker-table] tbody tr').count();
  if (tickerRows !== 4) return fail(`esperava 4 linhas na tabela da troca de ativos, encontrei ${tickerRows}.`);
  const verdict = (await tid('broker-verdict').innerText().catch(() => '')).trim();
  if (verdict !== 'Sem crescimento relevante') return fail(`veredito inesperado: "${verdict}".`);

  await browser.close();
  console.log('OK');
  process.exit(0);
}

main().catch((err) => fail(err && err.message ? err.message : String(err)));
