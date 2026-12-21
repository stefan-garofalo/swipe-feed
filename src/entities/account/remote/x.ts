// The X account: connecting is a full-page OAuth round trip (GET /api/x/connect, back to /?x=connected&as=...);
// disconnecting forgets the tokens here and revokes them at X (POST /api/x/disconnect).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { postJson, runOutcome } from "@/integrations/effect";

const DisconnectSchema = Schema.Struct({});

export const connectX = () => {
  window.location.assign("/api/x/connect");
};

export const disconnectX = () =>
  runOutcome(postJson("/api/x/disconnect", {}, DisconnectSchema).pipe(Effect.asVoid));

export interface XReturn {
  readonly message: string;
  readonly ok: boolean;
}

const readReturn = (): XReturn | null => {
  const query = new URLSearchParams(window.location.search);
  const how = query.get("x");
  if (how === null) {
    return null;
  }
  window.history.replaceState(null, "", window.location.pathname);
  return how === "connected"
    ? { message: `Connected as @${query.get("as") ?? ""}`, ok: true }
    : { message: query.get("reason") ?? "Connecting X failed", ok: false };
};

let taken: { readonly value: XReturn | null } | null = null;

/** Back from X: what happened, read once per page load from the address bar, which is then cleaned. */
export const takeXReturn = (): XReturn | null => {
  taken ??= { value: readReturn() };
  return taken.value;
};
