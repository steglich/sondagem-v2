import http from 'node:http';

// Retorna { url, baseUrl, hits, close }. `hits` conta os pedidos por caminho.
export async function startFixtureServer() {
  const hits = {};
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    hits[path] = (hits[path] || 0) + 1;
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><h1>Página de teste</h1><p>Texto visível.</p></body></html>');
    } else if (path === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'max-age=3600' });
      res.end('body { font-family: sans-serif; }');
    } else if (path === '/leak') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><button id="acao">Ação</button><script>'
        + "window.__leak = []; document.getElementById('acao').onclick = () => window.__leak.push(new Array(256 * 1024).fill(1));"
        + '</script></body></html>');
    } else if (path === '/no-leak') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><button id="acao">Ação</button><script>'
        + "document.getElementById('acao').onclick = () => { const a = new Array(256 * 1024).fill(1); a.length = 0; };"
        + '</script></body></html>');
    } else if (path === '/app') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if ((req.headers.cookie || '').includes('sess=1')) {
        hits['/app#logado'] = (hits['/app#logado'] || 0) + 1;
        res.end('<!doctype html><html><body><h1 id="logado">Área logada</h1></body></html>');
      } else {
        hits['/app#anonimo'] = (hits['/app#anonimo'] || 0) + 1;
        res.end('<!doctype html><html><body><h1>Login</h1><input type="password">'
          + "<script>document.cookie = 'sess=1; path=/';</script></body></html>");
      }
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    baseUrl: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
