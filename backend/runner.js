import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './lib/paths.js';
import { sessionPath } from './lib/sessions.js';
import { CancelledError, SessionExpiredError, throwIfAborted, sleep } from './lib/abort.js';
import { looksLikeLogin } from './lib/session-check.js';
import { installWriteGuard } from './lib/write-guard.js';
import { SCENARIOS } from './scenarios/index.js';

const ACTIVE = ['queued', 'running', 'waiting_login'];
const runs = new Map();
const controllers = new Map(); // id -> AbortController (só existe enquanto a execução está ativa)
const MAX_REAUTH = 2;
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
    blockedWrites: { count: 0, requests: [] },
  };
  runs.set(run.id, run);
  saveRun(run);
  controllers.set(run.id, new AbortController());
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

async function loginGate(run, signal) {
  throwIfAborted(signal);
  // SONDAGEM_LOGIN_HEADLESS=true existe SÓ para os testes automatizados.
  const headless = process.env.SONDAGEM_LOGIN_HEADLESS === 'true';
  const timeoutMs = Number(process.env.SONDAGEM_LOGIN_TIMEOUT_MS) || 10 * 60 * 1000;
  const browser = await chromium.launch({ headless });
  const closeLogin = () => browser.close().catch(() => {});
  signal.addEventListener('abort', closeLogin);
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
      signal.addEventListener('abort', () => reject(new CancelledError()), { once: true });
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
    signal.removeEventListener('abort', closeLogin);
    await browser.close().catch(() => {});
  }
}

// Usada pelos testes para esperar a fila esvaziar.
export function whenIdle() {
  return queue;
}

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
      saveRun(run); // grava blockedWrites
      currentScenario = null;
    }
    setStatus(run, 'done');
    log(run, 'info', 'Execução concluída.');
  } catch (err) {
    saveRun(run); // grava blockedWrites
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
