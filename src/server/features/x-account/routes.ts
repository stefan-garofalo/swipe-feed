// /api/x/*: connect, the OAuth callback, status and disconnect.
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { apiBase, revoke } from "../../integrations/x/oauth";
import { AppConfig } from "../../platform/config/app-config";
import { json } from "../../platform/http/response";
import { ownerRoute, publicRoute } from "../../platform/http/route";
import { Auth } from "../auth/service";
import { finishConnect, originOf, startConnect } from "./connect";
import { clientCreds, XTokens } from "./tokens";

/** A redirect the browser follows without sending this URL on as the referrer. */
const leave = (location: string) =>
  new Response(null, {
    headers: { "cache-control": "no-store", location, "referrer-policy": "no-referrer" },
    status: 303,
  });

const errorPage = (home: string, reason: string) =>
  `${home}/?x=error&reason=${encodeURIComponent(reason)}`;

const causeMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

export const statusRoute = ownerRoute(() =>
  Effect.gen(function* () {
    const tokens = yield* XTokens;
    // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    return json({ ...(yield* tokens.status) });
  }),
);

/** The owner taps Connect X: remember a PKCE verifier for this attempt, then send the browser to X. */
export const connectRoute = publicRoute((request: Request) =>
  Effect.gen(function* () {
    const home = originOf(request);
    const auth = yield* Auth;
    if (!(yield* auth.isOwner(request))) {
      return Response.redirect(`${home}/login`, 303);
    }
    return yield* startConnect(request).pipe(
      Effect.map(leave),
      Effect.catchTag("ConnectRefused", (refused) =>
        Effect.succeed(Response.redirect(errorPage(home, refused.message), 303)),
      ),
    );
  }),
);

/**
 * X sends the browser back here. The one-time state (stored server-side by /api/x/connect) proves the owner started
 * it, so this also works when an iPhone home-screen app finishes the sign-in in Safari, where the session cookie isn't.
 */
export const callbackRoute = publicRoute((request: Request) => {
  const home = originOf(request);
  return finishConnect(new URL(request.url).searchParams).pipe(
    Effect.map((username) => `${home}/?x=connected&as=${encodeURIComponent(username)}`),
    Effect.catchTag("ConnectRefused", (refused) =>
      Effect.succeed(errorPage(home, refused.message)),
    ),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("x callback", cause),
        errorPage(home, causeMessage(cause).slice(0, 200)),
      ),
    ),
    Effect.map(leave),
  );
});

/** Forget the X account here and revoke its tokens at X. */
export const disconnectRoute = ownerRoute(() =>
  Effect.gen(function* () {
    const settings = yield* AppConfig;
    const tokens = yield* XTokens;
    const plain = yield* tokens.disconnect;
    const creds = clientCreds(settings);
    if (Option.isSome(plain) && Option.isSome(creds)) {
      const base = apiBase(Option.getOrUndefined(settings.xApiBase));
      const { access, refresh } = plain.value;
      if (refresh !== null) {
        yield* revoke({ base, creds: creds.value, hint: "refresh_token", token: refresh });
      }
      yield* revoke({ base, creds: creds.value, hint: "access_token", token: access });
    }
    return json({ ok: true, x: { ...(yield* tokens.status) } });
  }),
);
