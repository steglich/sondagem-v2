// Simulador de home broker para testes e uso fora do horário de pregão.
// Sobe com `npm run sim -w backend` (porta 4300). Os dados são fictícios.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');

const LOGIN_HTML = '<!doctype html><html lang="pt-BR"><body><h1>Entrar</h1><input type="password">'
  + "<script>document.cookie = 'sess=1; path=/';</script></body></html>";

export async function startSim({ port = 0, tickMs = 100 } = {}) {
  const hits = { cotacoes: 0, ordem: 0, consulta: 0, favorito: 0 };
  let paused = false;

  const sendFile = (res, name, type) => {
    res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(readFileSync(join(PUBLIC, name)));
  };

  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const method = req.method.toUpperCase();
    if (method === 'GET' && path === '/') return sendFile(res, 'index.html', 'text/html');
    if (method === 'GET' && path === '/app.js') return sendFile(res, 'app.js', 'text/javascript');
    if (method === 'GET' && path === '/api/cotacoes') {
      hits.cotacoes += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (method === 'POST' && path === '/api/ordem') {
      hits.ordem += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (method === 'POST' && path === '/api/consulta') {
      hits.consulta += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (method === 'POST' && path === '/api/favorito') {
      hits.favorito += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (method === 'POST' && path === '/api/medida') {
      let corpo = '';
      req.on('data', (c) => { corpo += c; });
      req.on('end', () => {
        console.log(`MEDIDA ${corpo}`);
        res.writeHead(204);
        res.end();
      });
      return;
    }
    if (method === 'GET' && path === '/privado') {
      if ((req.headers.cookie || '').split(/;\s*/).includes('sess=1')) return sendFile(res, 'index.html', 'text/html');
      res.writeHead(302, { location: '/entrar' });
      return res.end();
    }
    if (method === 'GET' && path === '/entrar') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(LOGIN_HTML);
    }
    res.writeHead(404);
    res.end();
  });

  // Dois canais no mesmo servidor: o roteamento do upgrade é feito à mão.
  const feed = new WebSocketServer({ noServer: true });
  const chat = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url, 'http://x').pathname;
    const wss = path === '/feed' ? feed : path === '/chat' ? chat : null;
    if (!wss) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const broadcast = (wss, data) => {
    for (const client of wss.clients) if (client.readyState === 1) client.send(data);
  };
  const feedTimer = setInterval(() => {
    if (paused) return;
    const p = Math.round((30 + Math.random() * 10) * 100) / 100;
    broadcast(feed, JSON.stringify({ t: 'q', s: 'PETR4', p, cpf: '123.456.789-09' }));
  }, tickMs);
  const chatTimer = setInterval(() => broadcast(chat, JSON.stringify({ t: 'chat' })), 1000);

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actual = server.address().port;
  const host = port ? 'localhost' : '127.0.0.1';
  return {
    url: `http://${host}:${actual}/`,
    baseUrl: `http://${host}:${actual}`,
    hits,
    pause: () => { paused = true; },
    resume: () => { paused = false; },
    close: () => new Promise((resolve) => {
      clearInterval(feedTimer);
      clearInterval(chatTimer);
      for (const c of [...feed.clients, ...chat.clients]) c.terminate();
      server.close(resolve);
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sim = await startSim({ port: 4300 });
  console.log(`Simulador de home broker em ${sim.url}`);
}
