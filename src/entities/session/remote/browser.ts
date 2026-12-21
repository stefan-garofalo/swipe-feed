// The owner's session from the browser: sign in with the passcode, sign out, and mint the short-lived Convex token
// pair the live connection uses (GET /api/live/token, owner cookie required).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { getJson, postJson, runOutcome } from "@/integrations/effect";
import type { LiveSession } from "@/integrations/convex";

const LiveTokenReply = Schema.Struct({
  convexUrl: Schema.String,
  expiresAt: Schema.String,
  ownerToken: Schema.String,
  token: Schema.String,
});

const Done = Schema.Struct({});

export const loadLiveSession = () =>
  runOutcome(
    getJson("/api/live/token", LiveTokenReply).pipe(
      Effect.map((reply): LiveSession => ({
        convexUrl: reply.convexUrl,
        expiresAt: reply.expiresAt,
        ownerToken: reply.ownerToken,
        viewToken: reply.token,
      })),
    ),
  );

export const signIn = (passcode: string) =>
  runOutcome(postJson("/api/auth/login", { passcode }, Done));

/** Sign out; whatever the answer, the login page is where this ends. */
export const signOut = async () => {
  await runOutcome(postJson("/api/auth/logout", {}, Done));
  window.location.assign("/login");
};
