// Shared helpers for the agent CLIs: config from .env in the repo root, and calls to the app's agent API.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
for (const line of (fs.existsSync(path.join(ROOT, '.env')) ? fs.readFileSync(path.join(ROOT, '.env'), 'utf8') : '').split('\n')) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
export const PIECES = path.resolve(ROOT, process.env.PIECES_DIR || 'pieces');
export const FEED_URL = (process.env.FEED_URL || process.env.APP_URL || '').replace(/\/$/, '');
const TOKEN = process.env.AGENT_TOKEN || process.env.FEED_TOKEN || '';

export function die(msg) { console.error('feed: ' + msg); process.exit(1); }

/** JSON call to the app with the agent token. Retries network errors, 5xx and 429. */
export async function api(p, { method = 'GET', body, timeout = 60000 } = {}) {
  if (!FEED_URL) die('set FEED_URL (your Vercel URL) in .env');
  if (!TOKEN) die('set AGENT_TOKEN in .env');
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(FEED_URL + p, {
        method, headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
      });
      const text = await r.text();
      if (!r.ok) throw Object.assign(new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 300)}`), { status: r.status });
      return text ? JSON.parse(text) : {};
    } catch (e) {
      if (attempt >= 4 || (e.status && e.status < 500 && e.status !== 429)) throw e;
      await new Promise(res => setTimeout(res, 1500 * attempt));
    }
  }
}

/** Download something the app serves (media, reference images) with the agent token. */
export async function download(p, file) {
  const r = await fetch(FEED_URL + p, { headers: { authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`GET ${p} -> ${r.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return file;
}

export const pieceDirs = () => (fs.existsSync(PIECES) ? fs.readdirSync(PIECES).filter(d => fs.existsSync(path.join(PIECES, d, 'meta.json'))).sort() : []);
export function findPiece(arg) {
  if (!arg) return null;
  if (fs.existsSync(path.join(arg, 'meta.json'))) return path.resolve(arg);
  const name = pieceDirs().find(d => d === arg || parseInt(d, 10) === parseInt(arg, 10));
  return name ? path.join(PIECES, name) : null;
}
