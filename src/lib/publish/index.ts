// Wiring for the routes: the X client from env, Blob as the media source.
import { ConfigError, getDb } from '../db';
import { env } from '../env';
import { readBlob } from '../media';
import { createDryRunClient, createXClient, xCredentialsFromEnv, type XApi } from '../x/client';
import { publishDue, publishOne, type PublishDeps } from './publisher';
import { nowMs, sleep } from '../clock';

export function xFromEnv(): XApi {
  if (env.dryRun) return createDryRunClient((m, d) => console.log('[x dry-run]', m, JSON.stringify(d)));
  const credentials = xCredentialsFromEnv();
  if (!credentials) throw new ConfigError('X API credentials are not set (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET), or set X_DRY_RUN=true');
  return createXClient({ credentials, baseUrl: process.env.X_API_BASE || undefined });
}

export async function deps(): Promise<PublishDeps> {
  return { db: await getDb(), x: xFromEnv(), readMedia: readBlob, handle: env.xHandle, log: (m, d) => console.log('[publisher]', m, JSON.stringify(d ?? {})) };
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
