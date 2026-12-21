// /api/auth/login, /api/auth/logout and /api/live/token.
import { decodeLoose } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { Forbidden } from "../../platform/http/errors";
import { json } from "../../platform/http/response";
import { ownerRoute, publicRoute } from "../../platform/http/route";
import { sameOrigin } from "../auth/service";
import { clearedCookie, liveTokens, signIn } from "./operations";
import { LoginBody } from "./schemas";

const decodeLogin = decodeLoose(LoginBody);

/** The passcode from a JSON body (a body that is not JSON reads as `{}`) or from a form post. */
const passcodeOf = (request: Request) => {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    return Effect.tryPromise(() => request.json()).pipe(
      Effect.orElseSucceed(() => ({})),
      Effect.flatMap(decodeLogin),
      Effect.map((body) => body.passcode),
    );
  }
  return Effect.promise(() => request.formData()).pipe(
    // A file field is never the passcode.
    Effect.map((form) => {
      const value = form.get("passcode");
      return Predicate.isString(value) ? value : "";
    }),
  );
};

/** The login page posts the passcode here; the answer sets the session cookie. */
export const loginRoute = publicRoute((request: Request) =>
  Effect.gen(function* () {
    if (!sameOrigin(request)) {
      return yield* new Forbidden({ message: "cross-site request refused" });
    }
    const passcode = yield* passcodeOf(request);
    const cookie = yield* signIn(passcode);
    return json({ ok: true }, 200, { "set-cookie": cookie });
  }),
);

export const logoutRoute = publicRoute(() =>
  Effect.succeed(json({ ok: true }, 200, { "set-cookie": clearedCookie })),
);

/** A short-lived, read-only token the phone uses to subscribe to its live Convex queries, and the owner token for its writes. */
export const liveTokenRoute = ownerRoute(() => Effect.map(liveTokens, json));
