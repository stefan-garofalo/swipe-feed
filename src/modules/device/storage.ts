// Per-device preferences (the desktop view mode, a dismissed hint). Storage can be blocked or full in private modes;
// a preference is a convenience, so a failed read answers null and a failed write is ignored.
import * as Effect from "effect/Effect";
import { runNow } from "@/integrations/effect";

export const readPreference = (key: string) =>
  runNow(Effect.try(() => window.localStorage.getItem(key)).pipe(Effect.orElseSucceed(() => null)));

export const writePreference = (key: string, value: string) => {
  runNow(
    Effect.try(() => {
      window.localStorage.setItem(key, value);
    }).pipe(Effect.ignore),
  );
};

/** A random key for idempotent requests (a retried post must not queue twice). */
export const newKey = () => crypto.randomUUID().replaceAll("-", "");
