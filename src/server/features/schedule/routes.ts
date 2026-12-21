// /api/next-slot (the post sheet) and /api/settings (the Activity sheet's spacing).
import * as Effect from "effect/Effect";
import { decodeBody } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { ownerRoute } from "../../platform/http/route";
import { nextAutoSlot, saveSettings, scheduleInfo } from "./operations";
import { SettingsBody } from "./schemas";

/** The time "Schedule" would pick right now, shown in the post sheet before you confirm. */
export const nextSlotRoute = ownerRoute(() =>
  Effect.gen(function* () {
    const [at, schedule] = yield* Effect.all([nextAutoSlot, scheduleInfo], {
      concurrency: "unbounded",
    });
    return json({ at: new Date(at).toISOString(), schedule });
  }),
);

export const settingsRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(SettingsBody, request);
    return json(yield* saveSettings(body.spacingMin));
  }),
);
