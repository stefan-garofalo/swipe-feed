// Wiring for the routes: the X client from env, Blob as the media source.
import { getDb } from '../db';
import { env } from '../env';
import { readBlob } from '../media';
import { createDryRunClient, createXClient, type XApi } from '../x/client';
import { getAccessToken } from '../x/token-store';
import type { DB } from '../db';
import { publishDue, publishOne, type PublishDeps } from './publisher';
import { nowMs, sleep } from '../clock';

/** Dry run needs no X tokens. Otherwise tokens are fetched (and refreshed) only when a post actually goes out. */
export function xFor(db: DB): XApi {
  if (env.dryRun) return createDryRunClient((m, d) => console.log('[x dry-run]', m, JSON.stringify(d)));
  const base = process.env.X_API_BASE || undefined;
  return createXClient({ token: ({ force } = {}) => getAccessToken(db, { force, http: { base } }), baseUrl: base });
}

export async function deps(): Promise<PublishDeps> {
  const db = await getDb();
  return { db, x: xFor(db), readMedia: readBlob, handle: env.xHandle, log: (m, d) => console.log('[publisher]', m, JSON.stringify(d ?? {})) };
}

/** "Post now": wait out the undo hold inside the same function (next/server after()), then publish just that request. */
export async function publishAfterHold(requestId: string, runAt: string | null | undefined, budgetMs = 250_000) {
  const start = nowMs();
  const wait = Math.max(0, (runAt ? Date.parse(runAt) : start) - start) + 1500;
  if (wait > 90_000) return; // longer holds are left to the cron
  await sleep(wait);
  try { await publishOne(await deps(), requestId, start + budgetMs); } catch (e) { console.error('publish after hold', e); }
}

export { publishDue };
