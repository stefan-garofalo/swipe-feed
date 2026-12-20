// The connected X account's OAuth 2.0 tokens, in kv 'x_oauth', encrypted at rest (AES-256-GCM, key from SESSION_SECRET).
// X refresh tokens are single use: refreshing happens inside a transaction holding the kv row lock and re-checks expiry
// after taking it, so concurrent cron runs refresh once and the others pick up the new tokens instead of clobbering them.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, like, lt } from 'drizzle-orm';
import { ConfigError, type DB } from '../db';
import { kv } from '../db/schema';
import { now, nowMs } from '../clock';
import { env } from '../env';
import { hasMediaUploadScope, refreshTokens, XOAuthError, type ClientCreds, type OAuthHttp, type TokenSet } from './oauth2';

export const TOKEN_KEY = 'x_oauth';
const PKCE_PREFIX = 'x_pkce:';
const REFRESH_MARGIN_MS = 5 * 60_000;

/** Thrown when posting needs X and no account is connected (or it must be connected again). */
export class XNotConnected extends Error {}

type Stored = {
  access: string; refresh: string | null; // sealed
  expiresAt: number; scope: string; userId: string; username: string; connectedAt: string; refreshedAt: string | null;
  needsReconnect?: string | null;
};

function key() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new ConfigError('SESSION_SECRET must be at least 32 characters (it also encrypts the X tokens)');
  return createHash('sha256').update('swipe-feed x tokens:' + s).digest();
}
export function seal(plain: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), ct.toString('base64url'), c.getAuthTag().toString('base64url')].join('.');
}
export function unseal(sealed: string) {
  const [v, iv, ct, tag] = sealed.split('.');
  if (v !== 'v1') throw new Error('unknown token format');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

export function clientCreds(): ClientCreds | null {
  return env.xClientId && env.xClientSecret ? { clientId: env.xClientId, clientSecret: env.xClientSecret } : null;
}

async function write(db: DB, v: Stored) {
  const at = now();
  await db.insert(kv).values({ k: TOKEN_KEY, v, at }).onConflictDoUpdate({ target: kv.k, set: { v, at } });
}

export async function saveConnection(db: DB, t: TokenSet, me: { id: string; username: string }) {
  await write(db, {
    access: seal(t.accessToken), refresh: t.refreshToken ? seal(t.refreshToken) : null, expiresAt: t.expiresAt, scope: t.scope,
    userId: me.id, username: me.username, connectedAt: now().toISOString(), refreshedAt: null, needsReconnect: null,
  });
}

export async function connectionStatus(db: DB) {
  const [r] = await db.select().from(kv).where(eq(kv.k, TOKEN_KEY));
  const v = r?.v as Stored | undefined;
  const scopes = v?.scope ? v.scope.split(/\s+/).filter(Boolean) : [];
  return {
    configured: !!clientCreds(), dryRun: env.dryRun,
    connected: !!v && !v.needsReconnect, username: v?.username ?? null, needsReconnect: v?.needsReconnect ?? null,
    expiresAt: v ? new Date(v.expiresAt).toISOString() : null, scopes, canUploadMedia: hasMediaUploadScope(scopes), canRefresh: !!v?.refresh,
  };
}
export type XStatus = Awaited<ReturnType<typeof connectionStatus>>;

/**
 * A valid access token for the connected account, refreshed when it is within 5 minutes of expiry (or `force`, after X
 * answered 401). Throws XNotConnected when there is nothing usable.
 */
export async function getAccessToken(db: DB, { force = false, http }: { force?: boolean; http?: OAuthHttp } = {}): Promise<string> {
  const fresh = (v: Stored | undefined) => !!v && !v.needsReconnect && v.expiresAt - nowMs() > REFRESH_MARGIN_MS;
  const [r] = await db.select().from(kv).where(eq(kv.k, TOKEN_KEY));
  const v0 = r?.v as Stored | undefined;
  if (!v0) throw new XNotConnected('X is not connected: open the app and tap Connect X');
  if (v0.needsReconnect) throw new XNotConnected(`Connect X again: ${v0.needsReconnect}`);
  if (fresh(v0) && !force) return unseal(v0.access);
  const creds = clientCreds();
  if (!creds) throw new ConfigError('X_CLIENT_ID and X_CLIENT_SECRET are not set');

  // The transaction returns instead of throwing for a dead refresh token, so the needsReconnect mark it writes is committed.
  const out = await db.transaction(async (tx): Promise<{ token: string } | { reconnect: string }> => {
    const [row] = await tx.select().from(kv).where(eq(kv.k, TOKEN_KEY)).for('update');
    const v = row?.v as Stored | undefined;
    if (!v) throw new XNotConnected('X is not connected: open the app and tap Connect X');
    if (v.needsReconnect) throw new XNotConnected(`Connect X again: ${v.needsReconnect}`);
    // Someone else refreshed while we waited for the lock: use theirs.
    if (fresh(v) && (!force || v.access !== v0.access)) return { token: unseal(v.access) };
    if (!v.refresh) throw new XNotConnected('The X token expired and there is no refresh token (offline.access missing): tap Connect X');
    let t: TokenSet;
    try {
      t = await refreshTokens(creds, unseal(v.refresh), http);
    } catch (e) {
      if (e instanceof XOAuthError && e.needsReconnect) {
        await tx.update(kv).set({ v: { ...v, needsReconnect: e.message.slice(0, 300) }, at: now() }).where(eq(kv.k, TOKEN_KEY));
        return { reconnect: e.message };
      }
      throw e; // network trouble: try again next run
    }
    const next: Stored = { ...v, access: seal(t.accessToken), refresh: t.refreshToken ? seal(t.refreshToken) : v.refresh, expiresAt: t.expiresAt, scope: t.scope || v.scope, refreshedAt: now().toISOString() };
    await tx.update(kv).set({ v: next, at: now() }).where(eq(kv.k, TOKEN_KEY));
    return { token: t.accessToken };
  });
  if ('reconnect' in out) throw new XNotConnected(`Connect X again: ${out.reconnect}`);
  return out.token;
}

/** Forget the account; returns the plain tokens so the caller can revoke them at X. */
export async function disconnect(db: DB) {
  const [r] = await db.delete(kv).where(eq(kv.k, TOKEN_KEY)).returning();
  const v = r?.v as Stored | undefined;
  if (!v) return null;
  try { return { access: unseal(v.access), refresh: v.refresh ? unseal(v.refresh) : null }; } catch { return null; }
}

// ---- PKCE state for an authorization in progress: one-time, 10 minutes, keyed by the state value ----
export async function savePending(db: DB, state: string, p: { verifier: string; redirectUri: string }) {
  await db.delete(kv).where(and(like(kv.k, PKCE_PREFIX + '%'), lt(kv.at, new Date(nowMs() - 10 * 60_000))));
  await db.insert(kv).values({ k: PKCE_PREFIX + state, v: { verifier: seal(p.verifier), redirectUri: p.redirectUri }, at: now() });
}
/** Takes (and deletes) the pending authorization for this state, if it is under 10 minutes old. */
export async function takePending(db: DB, state: string) {
  if (!/^[\w-]{20,100}$/.test(state)) return null;
  const [r] = await db.delete(kv).where(and(eq(kv.k, PKCE_PREFIX + state), gt(kv.at, new Date(nowMs() - 10 * 60_000)))).returning();
  if (!r) return null;
  const v = r.v as { verifier: string; redirectUri: string };
  return { verifier: unseal(v.verifier), redirectUri: v.redirectUri };
}
