// The Connect X flow, shared by /api/x/connect and /api/x/callback.
import type { Backend as DB } from "../backend";
import { env } from "../env";
import {
  authorizeUrl,
  exchangeCode,
  getMe,
  hasMediaUploadScope,
  newState,
  pkcePair,
} from "./oauth2";
import type { OAuthHttp } from "./oauth2";
import { clientCreds, saveConnection, savePending, takePending } from "./token-store";

/** This deployment's public origin as the browser sees it. */
export const originOf = (req: Request) => {
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || u.host;
  const proto = req.headers.get("x-forwarded-proto") || u.protocol.replace(":", "");
  return `${proto}://${host}`;
};
export const redirectUriFor = (req: Request) =>
  env.xRedirectUri || `${originOf(req)}/api/x/callback`;

export const startConnect = async (db: DB, req: Request) => {
  const creds = clientCreds();
  if (!creds) {
    return { error: "X_CLIENT_ID and X_CLIENT_SECRET are not set" };
  }
  const state = newState();
  const { verifier, challenge } = pkcePair();
  const redirectUri = redirectUriFor(req);
  await savePending(db, state, { redirectUri, verifier });
  return { url: authorizeUrl({ challenge, clientId: creds.clientId, redirectUri, state }) };
};

/** Returns the connected username, or an error message for the app to show. */
export const finishConnect = async (
  db: DB,
  q: URLSearchParams,
  http?: OAuthHttp,
): Promise<{ username: string } | { error: string }> => {
  if (q.get("error")) {
    return {
      error:
        q.get("error") === "access_denied"
          ? "You cancelled on X"
          : `X said: ${q.get("error_description") || q.get("error")}`,
    };
  }
  const code = q.get("code");
  const state = q.get("state") || "";
  if (!code) {
    return { error: "X sent no authorization code" };
  }
  const pending = await takePending(db, state);
  if (!pending) {
    return { error: "That sign-in link expired or was already used. Tap Connect X again." };
  }
  const creds = clientCreds();
  if (!creds) {
    return { error: "X_CLIENT_ID and X_CLIENT_SECRET are not set" };
  }
  const tokens = await exchangeCode(
    creds,
    { code, redirectUri: pending.redirectUri, verifier: pending.verifier },
    http,
  );
  const me = await getMe(tokens.accessToken, http);
  const want = env.xHandle;
  if (want && me.username.toLowerCase() !== want.toLowerCase()) {
    return {
      error: `You signed in to X as @${me.username}, but X_HANDLE is @${want}. Sign in as @${want} and connect again.`,
    };
  }
  const granted = tokens.scope.split(/\s+/u).filter(Boolean);
  if (!granted.includes("tweet.write")) {
    return {
      error:
        "X did not grant tweet.write. Check the app permissions are Read and write, then connect again.",
    };
  }
  if (!hasMediaUploadScope(granted)) {
    return {
      error:
        "X did not grant the media scope. Image and video uploads need it: check the app permissions, then tap Reconnect X.",
    };
  }
  await saveConnection(db, tokens, me);
  return { username: me.username };
};
