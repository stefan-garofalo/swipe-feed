import { ConfigError } from './db';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
export const bad = (msg: string, status = 400) => json({ error: msg }, status);

export async function readBody<T = Record<string, any>>(req: Request, limit = 64 * 1024): Promise<T> {
  const text = await req.text();
  if (text.length > limit) throw new HttpError(413, 'body too large');
  try { return (text ? JSON.parse(text) : {}) ?? {}; } catch { throw new HttpError(400, 'body is not JSON'); }
}

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return bad(e.message, e.status);
  if (e instanceof ConfigError) return bad(e.message, 503);
  console.error(e);
  return bad('server error: ' + ((e as Error)?.message || String(e)), 500);
}

/** Links shown in the app: plain https URLs only (no javascript: or data: schemes). */
export const httpsUrl = (u: unknown) => { const v = String(u ?? '').trim(); return /^https:\/\/[^\s"'<>`]+$/.test(v) ? v : null; };
