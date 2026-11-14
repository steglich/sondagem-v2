// Teste de fumaça da interface. Pré-condição: `npm run dev` rodando (API em 3000, interface em 4200).
import { chromium } from 'playwright';

const UI_URL = 'http://localhost:4200';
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

  await browser.close();
  console.log('OK');
  process.exit(0);
}

main().catch((err) => fail(err && err.message ? err.message : String(err)));
