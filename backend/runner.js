import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './lib/paths.js';
import { sessionPath } from './lib/sessions.js';
import { SCENARIOS } from './scenarios/index.js';

const ACTIVE = ['queued', 'running', 'waiting_login'];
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

// Usada pelos testes para esperar a fila esvaziar.
export function whenIdle() {
  return queue;
}

async function executeRun(run) {
  let browser = null;
  try {
    setStatus(run, 'running');
    log(run, 'info', 'Execução iniciada.');
    if (run.requireLogin) await loginGate(run);
    const sessionFile = sessionPath(run.url);
    const hasSession = existsSync(sessionFile);
    if (hasSession) log(run, 'info', `Usando a sessão salva de ${new URL(run.url).host}.`);
    browser = await chromium.launch({ headless: process.env.SONDAGEM_HEADLESS !== 'false' });
    const ctx = {
      run,
      config: run.config,
      browser,
      newContext: (extra = {}) =>
        browser.newContext({ ...(hasSession ? { storageState: sessionFile } : {}), ...extra }),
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
