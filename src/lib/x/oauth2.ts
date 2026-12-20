// OAuth 2.0 Authorization Code Flow with PKCE for X (confidential client), as X documents it:
// https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code
// Pure HTTP helpers; storing tokens is token-store.ts.
import { createHash, randomBytes } from 'node:crypto';
import { nowMs } from '../clock';

export const AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
// X's OAuth 2.0 scope for media upload is `media` (OpenAPI securitySchemes.OAuth2UserToken).
// Older docs and some clients say `media.write`; X may echo either. Prefer the canonical name.
export const MEDIA_UPLOAD_SCOPE = 'media';
export const SCOPES = ['tweet.read', 'tweet.write', 'users.read', MEDIA_UPLOAD_SCOPE, 'offline.access'];

/** True when the token can call POST /2/media/upload/* (canonical `media`, or legacy `media.write`). */
export function hasMediaUploadScope(scopes: string[] | string): boolean {
  const list = typeof scopes === 'string' ? scopes.split(/\s+/).filter(Boolean) : scopes;
  return list.includes('media') || list.includes('media.write');
}

export type ClientCreds = { clientId: string; clientSecret: string };
export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: number; scope: string };

const b64url = (b: Buffer) => b.toString('base64url');
/** RFC 7636: a 43-character verifier and its S256 challenge. */
export function pkcePair(verifier = b64url(randomBytes(32))) {
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}
export const newState = () => b64url(randomBytes(32));

export function authorizeUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string; scopes?: string[] }) {
  const u = new URL(AUTHORIZE_URL);
  u.search = new URLSearchParams({
    response_type: 'code', client_id: o.clientId, redirect_uri: o.redirectUri, scope: (o.scopes ?? SCOPES).join(' '),
    state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256',
  }).toString();
  return u.toString();
}

export class XOAuthError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) { super(message); }
  /** The refresh token is dead (revoked, expired or already used): only a new Connect fixes it. */
  get needsReconnect() { return this.code === 'invalid_grant' || this.code === 'invalid_request' || this.status === 401; }
}

type Fetch = typeof fetch;
const basic = (c: ClientCreds) => 'Basic ' + Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64');

async function tokenCall(base: string, c: ClientCreds, form: Record<string, string>, f: Fetch, now: number): Promise<TokenSet> {
  let res: Response;
  try {
    res = await f(`${base}/2/oauth2/token`, {
      method: 'POST', body: new URLSearchParams({ ...form, client_id: c.clientId }).toString(), signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(c) },
    });
  } catch (e) { throw new XOAuthError(`X token endpoint unreachable: ${(e as Error).message}`); }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new XOAuthError(`X token request failed (${res.status}): ${j.error_description || j.error || 'no access token'}`, res.status, j.error);
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? null, expiresAt: now + (Number(j.expires_in) || 7200) * 1000, scope: String(j.scope ?? '') };
}

export type OAuthHttp = { base?: string; fetch?: Fetch; now?: () => number };
const cfg = (h: OAuthHttp = {}) => ({ base: (h.base ?? 'https://api.x.com').replace(/\/$/, ''), f: h.fetch ?? fetch, now: (h.now ?? nowMs)() });

export function exchangeCode(c: ClientCreds, o: { code: string; verifier: string; redirectUri: string }, h?: OAuthHttp) {
  const { base, f, now } = cfg(h);
  return tokenCall(base, c, { grant_type: 'authorization_code', code: o.code, redirect_uri: o.redirectUri, code_verifier: o.verifier }, f, now);
}

export async function refreshTokens(c: ClientCreds, refreshToken: string, h?: OAuthHttp) {
  const { base, f, now } = cfg(h);
  const t = await tokenCall(base, c, { grant_type: 'refresh_token', refresh_token: refreshToken }, f, now);
  return { ...t, refreshToken: t.refreshToken ?? refreshToken }; // X rotates refresh tokens; keep the old one only if none came back
}

export async function revoke(c: ClientCreds, token: string, hint: 'access_token' | 'refresh_token', h?: OAuthHttp) {
  const { base, f } = cfg(h);
  await f(`${base}/2/oauth2/revoke`, {
    method: 'POST', body: new URLSearchParams({ token, token_type_hint: hint, client_id: c.clientId }).toString(), signal: AbortSignal.timeout(10_000),
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(c) },
  }).catch(() => null);
}

export async function getMe(accessToken: string, h?: OAuthHttp): Promise<{ id: string; username: string; name: string }> {
  const { base, f } = cfg(h);
  const res = await f(`${base}/2/users/me`, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j?.data?.username) throw new XOAuthError(`X /2/users/me failed (${res.status}): ${j?.detail || j?.title || 'no user'}`, res.status);
  return { id: String(j.data.id), username: String(j.data.username), name: String(j.data.name ?? '') };
}
