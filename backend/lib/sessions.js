import { join } from 'node:path';
import { dataDir } from './paths.js';

// Um arquivo por host (com porta, se houver). Ex.: app.exemplo.com.json, localhost_4300.json
export function sessionPath(url) {
  const host = new URL(url).host.replace(/[^a-zA-Z0-9.-]/g, '_');
  return join(dataDir(), 'sessions', `${host}.json`);
}
