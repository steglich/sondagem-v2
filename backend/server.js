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

app.post('/api/runs/:id/continue', (req, res) => {
  const outcome = runner.continueRun(req.params.id);
  if (outcome === 'not_found') return res.status(404).json({ error: 'Execução não encontrada.' });
  if (outcome === 'not_waiting') {
    return res.status(409).json({ error: 'A execução não está aguardando login.' });
  }
  res.status(204).end();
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
