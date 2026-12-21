// OAuth 2.0 Authorization Code Flow with PKCE for X (confidential client), as X documents it:
// https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code
// Pure HTTP helpers; storing tokens is token-store.ts.
import { createHash, randomBytes } from "node:crypto";
import { nowMs } from "../clock";
import { field, isText, parseJson } from "../json";
import type { Json } from "../json";

export const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
// X's OAuth 2.0 scope for media upload is `media` (OpenAPI securitySchemes.OAuth2UserToken).
// Older docs and some clients say `media.write`; X may echo either. Prefer the canonical name.
export const MEDIA_UPLOAD_SCOPE = "media";
export const SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  MEDIA_UPLOAD_SCOPE,
  "offline.access",
];

/** True when the token can call POST /2/media/upload/* (canonical `media`, or legacy `media.write`). */
export const hasMediaUploadScope = (scopes: string[] | string): boolean => {
  const list = Array.isArray(scopes) ? scopes : scopes.split(/\s+/u).filter(Boolean);
  return list.includes("media") || list.includes("media.write");
};

export interface ClientCreds {
  clientId: string;
  clientSecret: string;
}
export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string;
}

const b64url = (b: Buffer) => b.toString("base64url");
/** RFC 7636: a 43-character verifier and its S256 challenge. */
export const pkcePair = (verifier = b64url(randomBytes(32))) => ({
  challenge: b64url(createHash("sha256").update(verifier).digest()),
  verifier,
});
export const newState = () => b64url(randomBytes(32));

export const authorizeUrl = (o: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  scopes?: string[];
}) => {
  const u = new URL(AUTHORIZE_URL);
  u.search = new URLSearchParams({
    client_id: o.clientId,
    code_challenge: o.challenge,
    code_challenge_method: "S256",
    redirect_uri: o.redirectUri,
    response_type: "code",
    scope: (o.scopes ?? SCOPES).join(" "),
    state: o.state,
  }).toString();
  return u.toString();
};

export class XOAuthError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "XOAuthError";
    this.status = status;
    this.code = code;
  }
  /** The refresh token is dead (revoked, expired or already used): only a new Connect fixes it. */
  get needsReconnect() {
    return this.code === "invalid_grant" || this.code === "invalid_request" || this.status === 401;
  }
}

type Fetch = typeof fetch;
const basic = (c: ClientCreds) =>
  `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString("base64")}`;

/** The message of a thrown value, as `(error as Error).message` reads it for every Error. */
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** The response body as JSON; an empty or malformed body reads as `{}`. */
const readJson = async (res: Response): Promise<Json> => {
  try {
    const body = await res.text();
    return parseJson(body);
  } catch {
    return {};
  }
};

const tokenCall = async (
  base: string,
  c: ClientCreds,
  form: Record<string, string>,
  f: Fetch,
  now: number,
): Promise<TokenSet> => {
  let res: Response;
  try {
    res = await f(`${base}/2/oauth2/token`, {
      body: new URLSearchParams({ ...form, client_id: c.clientId }).toString(),
      headers: { authorization: basic(c), "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new XOAuthError(`X token endpoint unreachable: ${messageOf(error)}`);
  }
  const j = await readJson(res);
  const accessToken = field(j, "access_token");
  const code = field(j, "error");
  if (!res.ok || !accessToken) {
    throw new XOAuthError(
      `X token request failed (${res.status}): ${String(field(j, "error_description") || code || "no access token")}`,
      res.status,
      isText(code) ? code : undefined,
    );
  }
  const refreshToken = field(j, "refresh_token");
  return {
    accessToken: String(accessToken),
    expiresAt: now + (Number(field(j, "expires_in")) || 7200) * 1000,
    refreshToken: refreshToken === undefined || refreshToken === null ? null : String(refreshToken),
    scope: String(field(j, "scope") ?? ""),
  };
};

export interface OAuthHttp {
  base?: string;
  fetch?: Fetch;
  now?: () => number;
}
const cfg = (h: OAuthHttp = {}) => ({
  base: (h.base ?? "https://api.x.com").replace(/\/$/u, ""),
  f: h.fetch ?? fetch,
  now: (h.now ?? nowMs)(),
});

export const exchangeCode = (
  c: ClientCreds,
  o: { code: string; verifier: string; redirectUri: string },
  h?: OAuthHttp,
) => {
  const { base, f, now } = cfg(h);
  return tokenCall(
    base,
    c,
    {
      code: o.code,
      code_verifier: o.verifier,
      grant_type: "authorization_code",
      redirect_uri: o.redirectUri,
    },
    f,
    now,
  );
};

export const refreshTokens = async (c: ClientCreds, refreshToken: string, h?: OAuthHttp) => {
  const { base, f, now } = cfg(h);
  const t = await tokenCall(
    base,
    c,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    f,
    now,
  );
  // X rotates refresh tokens; keep the old one only if none came back
  return { ...t, refreshToken: t.refreshToken ?? refreshToken };
};

export const revoke = async (
  c: ClientCreds,
  token: string,
  hint: "access_token" | "refresh_token",
  h?: OAuthHttp,
) => {
  const { base, f } = cfg(h);
  await f(`${base}/2/oauth2/revoke`, {
    body: new URLSearchParams({ client_id: c.clientId, token, token_type_hint: hint }).toString(),
    headers: { authorization: basic(c), "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
};

export const getMe = async (
  accessToken: string,
  h?: OAuthHttp,
): Promise<{ id: string; username: string; name: string }> => {
  const { base, f } = cfg(h);
  const res = await f(`${base}/2/users/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  const j = await readJson(res);
  const data = field(j, "data");
  const username = field(data, "username");
  if (!res.ok || !username) {
    throw new XOAuthError(
      `X /2/users/me failed (${res.status}): ${String(field(j, "detail") || field(j, "title") || "no user")}`,
      res.status,
    );
  }
  return {
    id: String(field(data, "id")),
    name: String(field(data, "name") ?? ""),
    username: String(username),
  };
};
