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
