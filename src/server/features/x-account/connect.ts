// The Connect X flow behind /api/x/connect and /api/x/callback: remember a PKCE verifier for this attempt, send the
// browser to X, then trade the code for tokens, check the account and store it.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  apiBase,
  authorizeUrl,
  exchangeCode,
  getMe,
  hasMediaUploadScope,
  newState,
  pkcePair,
  scopeList,
} from "../../integrations/x/oauth";
import { AppConfig } from "../../platform/config/app-config";
import { ConnectRefused } from "./errors";
import { clientCreds, XTokens } from "./tokens";

const firstSet = (...values: readonly (string | null)[]) =>
  values.find((value) => value !== null && value !== "") ?? "";

/** This deployment's public origin as the browser sees it. */
export const originOf = (request: Request) => {
  const url = new URL(request.url);
  const host = firstSet(
    request.headers.get("x-forwarded-host"),
    request.headers.get("host"),
    url.host,
  );
  const proto = firstSet(request.headers.get("x-forwarded-proto"), url.protocol.replace(":", ""));
  return `${proto}://${host}`;
};

const NO_CREDS = "X_CLIENT_ID and X_CLIENT_SECRET are not set";

/** The X authorize URL for a new sign-in, with its one-time state saved. */
export const startConnect = Effect.fn("XAccount.startConnect")(function* (request: Request) {
  const settings = yield* AppConfig;
  const tokens = yield* XTokens;
  const creds = clientCreds(settings);
  if (Option.isNone(creds)) {
    return yield* new ConnectRefused({ message: NO_CREDS });
  }
  const state = newState();
  const { challenge, verifier } = pkcePair();
  const redirectUri =
    settings.xRedirectUri === "" ? `${originOf(request)}/api/x/callback` : settings.xRedirectUri;
  yield* tokens.savePending(state, { redirectUri, verifier });
  return authorizeUrl({ challenge, clientId: creds.value.clientId, redirectUri, state });
});

/** Finishes a sign-in X sent back; the connected username. */
export const finishConnect = Effect.fn("XAccount.finishConnect")(function* (
  query: URLSearchParams,
) {
  const settings = yield* AppConfig;
  const tokens = yield* XTokens;
  const error = query.get("error") ?? "";
  if (error !== "") {
    return yield* new ConnectRefused({
      message:
        error === "access_denied"
          ? "You cancelled on X"
          : `X said: ${firstSet(query.get("error_description"), error)}`,
    });
  }
  const code = query.get("code") ?? "";
  if (code === "") {
    return yield* new ConnectRefused({ message: "X sent no authorization code" });
  }
  const pending = yield* tokens.takePending(query.get("state") ?? "");
  if (Option.isNone(pending)) {
    return yield* new ConnectRefused({
      message: "That sign-in link expired or was already used. Tap Connect X again.",
    });
  }
  const creds = clientCreds(settings);
  if (Option.isNone(creds)) {
    return yield* new ConnectRefused({ message: NO_CREDS });
  }
  const base = apiBase(Option.getOrUndefined(settings.xApiBase));
  const granted = yield* exchangeCode({
    base,
    code,
    creds: creds.value,
    redirectUri: pending.value.redirectUri,
    verifier: pending.value.verifier,
  });
  const me = yield* getMe({ accessToken: granted.accessToken, base });
  const want = settings.xHandle;
  if (want !== "" && me.username.toLowerCase() !== want.toLowerCase()) {
    return yield* new ConnectRefused({
      message: `You signed in to X as @${me.username}, but X_HANDLE is @${want}. Sign in as @${want} and connect again.`,
    });
  }
  const scopes = scopeList(granted.scope);
  if (!scopes.includes("tweet.write")) {
    return yield* new ConnectRefused({
      message:
        "X did not grant tweet.write. Check the app permissions are Read and write, then connect again.",
    });
  }
  if (!hasMediaUploadScope(scopes)) {
    return yield* new ConnectRefused({
      message:
        "X did not grant the media scope. Image and video uploads need it: check the app permissions, then tap Reconnect X.",
    });
  }
  yield* tokens.saveConnection(granted, me);
  return me.username;
});
