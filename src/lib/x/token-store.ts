// The connected X account's OAuth 2.0 tokens, in kv 'x_oauth', encrypted at rest (AES-256-GCM, key from SESSION_SECRET,
// which never leaves the Next.js server). X refresh tokens are single use: refreshing takes a short lease in Convex
// first (convex/kv.ts beginRefresh), so overlapping runs refresh once and the others pick up the new tokens.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { api } from "../../../convex/_generated/api";
import { ConfigError } from "../backend";
import type { Backend } from "../backend";
import { now, nowMs, sleep } from "../clock";
import { env } from "../env";
import { optionalText, text } from "../json";
import type { JsonRecord } from "../json";
import { hasMediaUploadScope, refreshTokens, XOAuthError } from "./oauth2";
import type { ClientCreds, OAuthHttp, TokenSet } from "./oauth2";

export const TOKEN_KEY = "x_oauth";
const REFRESH_MARGIN_MS = 5 * 60_000;
const WAIT_STEP_MS = 400;
const WAIT_TRIES = 75;

/** Thrown when posting needs X and no account is connected (or it must be connected again). */
export class XNotConnectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XNotConnectedError";
  }
}
/** The name callers and tests already use for XNotConnectedError. */
export const XNotConnected = XNotConnectedError;

interface Stored {
  /** sealed */
  access: string;
  connectedAt: string;
  expiresAt: number;
  needsReconnect?: string | null;
  /** sealed */
  refresh: string | null;
  refreshedAt: string | null;
  scope: string;
  userId: string;
  username: string;
}

/** The token row as Convex hands it back (beginRefresh), read field by field. */
const storedOf = (value: JsonRecord): Stored => ({
  access: text(value.access),
  connectedAt: text(value.connectedAt),
  expiresAt: Number(value.expiresAt),
  needsReconnect: optionalText(value.needsReconnect),
  refresh: optionalText(value.refresh),
  refreshedAt: optionalText(value.refreshedAt),
  scope: text(value.scope),
  userId: text(value.userId),
  username: text(value.username),
});

const key = () => {
  const secret = process.env.SESSION_SECRET ?? "";
  if (secret.length < 32) {
    throw new ConfigError(
      "SESSION_SECRET must be at least 32 characters (it also encrypts the X tokens)",
    );
  }
  return createHash("sha256").update(`swipe-feed x tokens:${secret}`).digest();
};

export const seal = (plain: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf-8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    body.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
};

export const unseal = (sealed: string) => {
  const [version, iv = "", body = "", tag = ""] = sealed.split(".");
  if (version !== "v1") {
    throw new Error("unknown token format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf-8");
};

export const clientCreds = (): ClientCreds | null =>
  env.xClientId && env.xClientSecret
    ? { clientId: env.xClientId, clientSecret: env.xClientSecret }
    : null;

const readStored = async (backend: Backend) => {
  const row = await backend.query(api.kv.get, { k: TOKEN_KEY });
  // SAFETY: only this module writes kv 'x_oauth', always with the Stored shape.
  return (row?.v as Stored | undefined) ?? undefined;
};

export const saveConnection = async (
  backend: Backend,
  tokens: TokenSet,
  me: { id: string; username: string },
) => {
  const value: Stored = {
    access: seal(tokens.accessToken),
    connectedAt: now().toISOString(),
    expiresAt: tokens.expiresAt,
    needsReconnect: null,
    refresh: tokens.refreshToken ? seal(tokens.refreshToken) : null,
    refreshedAt: null,
    scope: tokens.scope,
    userId: me.id,
    username: me.username,
  };
  await backend.mutation(api.kv.set, { k: TOKEN_KEY, v: value });
};

export const connectionStatus = async (backend: Backend) => {
  const stored = await readStored(backend);
  const scopes = stored?.scope ? stored.scope.split(/\s+/u).filter(Boolean) : [];
  return {
    canRefresh: Boolean(stored?.refresh),
    canUploadMedia: hasMediaUploadScope(scopes),
    configured: Boolean(clientCreds()),
    connected: Boolean(stored) && !stored?.needsReconnect,
    dryRun: env.dryRun,
    expiresAt: stored ? new Date(stored.expiresAt).toISOString() : null,
    needsReconnect: stored?.needsReconnect ?? null,
    scopes,
    username: stored?.username ?? null,
  };
};
export type XStatus = Awaited<ReturnType<typeof connectionStatus>>;

const refreshWithLease = async (
  backend: Backend,
  creds: ClientCreds,
  lease: string,
  stored: Stored,
  http?: OAuthHttp,
) => {
  if (!stored.refresh) {
    await backend.mutation(api.kv.finishRefresh, { lease });
    throw new XNotConnected(
      "The X token expired and there is no refresh token (offline.access missing): tap Connect X",
    );
  }
  let tokens: TokenSet;
  try {
    tokens = await refreshTokens(creds, unseal(stored.refresh), http);
  } catch (error) {
    if (error instanceof XOAuthError && error.needsReconnect) {
      await backend.mutation(api.kv.finishRefresh, { lease, reconnect: error.message });
      throw new XNotConnected(`Connect X again: ${error.message}`);
    }
    // network trouble: release the lease and try again next run
    await backend.mutation(api.kv.finishRefresh, { lease });
    throw error;
  }
  const next: Partial<Stored> = {
    access: seal(tokens.accessToken),
    expiresAt: tokens.expiresAt,
    refresh: tokens.refreshToken ? seal(tokens.refreshToken) : stored.refresh,
    refreshedAt: now().toISOString(),
    scope: tokens.scope || stored.scope,
  };
  await backend.mutation(api.kv.finishRefresh, { lease, next });
  return tokens.accessToken;
};

/** A token refresh in progress: who asks, with what, and the stored token they saw. */
interface RefreshAsk {
  backend: Backend;
  creds: ClientCreds;
  first: Stored;
  force: boolean;
  http?: OAuthHttp;
}

/**
 * Take the refresh lease (or pick up the tokens another run just refreshed), polling one attempt at a time while
 * another run holds the lease.
 */
const tokenAfterLease = async (ask: RefreshAsk, attempt: number): Promise<string> => {
  if (attempt >= WAIT_TRIES) {
    throw new Error("Timed out waiting for another run to refresh the X token");
  }
  const { backend, creds, first, force, http } = ask;
  const step = await backend.mutation(api.kv.beginRefresh, {
    force,
    marginMs: REFRESH_MARGIN_MS,
    staleAccess: first.access,
  });
  if (step.state === "missing") {
    throw new XNotConnected("X is not connected: open the app and tap Connect X");
  }
  if (step.state === "reconnect") {
    throw new XNotConnected(`Connect X again: ${step.reason}`);
  }
  if (step.state === "fresh") {
    const stored = storedOf(step.stored);
    return unseal(stored.access);
  }
  if (step.state === "mine") {
    const stored = storedOf(step.stored);
    return refreshWithLease(backend, creds, step.lease, stored, http);
  }
  // another run is refreshing right now: wait for its tokens
  await sleep(WAIT_STEP_MS);
  return tokenAfterLease(ask, attempt + 1);
};

/**
 * A valid access token for the connected account, refreshed when it is within 5 minutes of expiry (or `force`, after X
 * answered 401). Throws XNotConnected when there is nothing usable.
 */
export const getAccessToken = async (
  backend: Backend,
  { force = false, http }: { force?: boolean; http?: OAuthHttp } = {},
): Promise<string> => {
  const first = await readStored(backend);
  if (!first) {
    throw new XNotConnected("X is not connected: open the app and tap Connect X");
  }
  if (first.needsReconnect) {
    throw new XNotConnected(`Connect X again: ${first.needsReconnect}`);
  }
  if (!force && first.expiresAt - nowMs() > REFRESH_MARGIN_MS) {
    return unseal(first.access);
  }
  const creds = clientCreds();
  if (!creds) {
    throw new ConfigError("X_CLIENT_ID and X_CLIENT_SECRET are not set");
  }
  return tokenAfterLease({ backend, creds, first, force, http }, 0);
};

/** Forget the account; returns the plain tokens so the caller can revoke them at X. */
export const disconnect = async (backend: Backend) => {
  // SAFETY: only this module writes kv 'x_oauth', always with the Stored shape.
  const stored = (await backend.mutation(api.kv.remove, { k: TOKEN_KEY })) as Stored | null;
  if (!stored) {
    return null;
  }
  try {
    return {
      access: unseal(stored.access),
      refresh: stored.refresh ? unseal(stored.refresh) : null,
    };
  } catch {
    return null;
  }
};

// ---- PKCE state for an authorization in progress: one-time, 10 minutes, keyed by the state value ----
export const savePending = async (
  backend: Backend,
  state: string,
  pending: { redirectUri: string; verifier: string },
) => {
  await backend.mutation(api.kv.savePending, {
    state,
    value: { redirectUri: pending.redirectUri, verifier: seal(pending.verifier) },
  });
};

/** Takes (and deletes) the pending authorization for this state, if it is under 10 minutes old. */
export const takePending = async (backend: Backend, state: string) => {
  if (!/^[\w-]{20,100}$/u.test(state)) {
    return null;
  }
  // SAFETY: savePending writes exactly this shape.
  const value = (await backend.mutation(api.kv.takePending, { state })) as {
    redirectUri: string;
    verifier: string;
  } | null;
  return value ? { redirectUri: value.redirectUri, verifier: unseal(value.verifier) } : null;
};
