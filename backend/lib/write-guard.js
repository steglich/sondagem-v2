const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_LISTED = 50;

// Instala o bloqueio no contexto. `onFirstBlock` é chamado uma vez, na primeira requisição bloqueada.
export async function installWriteGuard(context, run, onFirstBlock) {
  const allow = run.config.allowWriteUrlPatterns || [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const url = request.url();
    if (SAFE_METHODS.has(method) || allow.some((pattern) => url.includes(pattern))) {
      return route.continue();
    }
    const first = run.blockedWrites.count === 0;
    run.blockedWrites.count += 1;
    let reduced = 'url-invalida';
    try {
      const parsed = new URL(url);
      reduced = parsed.origin + parsed.pathname; // sem query string, sem fragmento
    } catch {}
    if (run.blockedWrites.requests.length < MAX_LISTED) {
      run.blockedWrites.requests.push({ method, url: reduced });
    }
    if (first) onFirstBlock(method, reduced);
    return route.abort('blockedbyclient');
  });
}
