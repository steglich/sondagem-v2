import express from 'express';
import cors from 'cors';
import { pathToFileURL } from 'node:url';
import * as runner from './runner.js';
import { validateRunRequest } from './lib/validation.js';
import { compareRuns } from './lib/compare.js';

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

// Precisa vir antes de GET /api/runs/:id, senão "compare" é tratado como id.
app.get('/api/runs/compare', (req, res) => {
  const { a, b } = req.query;
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return res.status(400).json({ error: 'Informe os parâmetros a e b.' });
  }
  if (a === b) return res.status(400).json({ error: 'Escolha duas execuções diferentes.' });
  const runA = runner.getRun(a);
  const runB = runner.getRun(b);
  if (!runA || !runB) return res.status(404).json({ error: 'Execução não encontrada.' });
  if (runA.status !== 'done' || runB.status !== 'done') {
    return res.status(409).json({ error: 'Só é possível comparar execuções concluídas.' });
  }
  if (runA.url !== runB.url) {
    return res.status(400).json({ error: 'As execuções são de URLs diferentes.' });
  }
  res.json(compareRuns(runA, runB));
});

app.get('/api/runs/:id', (req, res) => {
  const run = runner.getRun(req.params.id);
  if (!run) return res.status(404).json({ error: 'Execução não encontrada.' });
  res.json(run);
});

app.post('/api/runs/:id/continue', (req, res) => {
  const outcome = runner.continueRun(req.params.id);
  if (outcome === 'not_found') return res.status(404).json({ error: 'Execução não encontrada.' });
  if (outcome === 'not_waiting') {
    return res.status(409).json({ error: 'A execução não está aguardando login.' });
  }
  res.status(204).end();
});

app.post('/api/runs/:id/cancel', (req, res) => {
  const outcome = runner.cancelRun(req.params.id);
  if (outcome === 'not_found') return res.status(404).json({ error: 'Execução não encontrada.' });
  if (outcome === 'not_active') return res.status(409).json({ error: 'A execução já terminou.' });
  res.status(202).json(runner.getRun(req.params.id));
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
