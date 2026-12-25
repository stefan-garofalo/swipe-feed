// The phone's own writes: swipe, Later, Undo, Restore, a rejection reason, reorder, the Activity sheet's actions, the
// thread sheet, "make more drafts" and the spacing setting. Each takes the short-lived owner token from
// /api/live/token (owner cookie required) and runs with the server settings signed into it, so a mutation never uses a
// value the browser chose. Each answers exactly what its server twin answers for the Next.js routes. A write that needs
// after-response work (a "Post now", a Retry, an edit or batch relay) also hands it to the server (lib/handoff.ts).
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation } from "./_generated/server";
import { asOwner, asResult, runMutation } from "./lib/effect/run";
import {
  DecideBody,
  decide as decideItem,
  DeferBody,
  defer as deferItem,
  restore as restoreItem,
} from "./lib/feed";
import { handOff, handOffQueued, handOffRetry } from "./lib/handoff";
import { decodeLoose, jsonOf } from "./lib/json";
import { SaveBody, saveAndAnnounce } from "./lib/rejections";
import { newBatch, reorder as reorderPosts, requestAction as actOnRequest } from "./lib/requests";
import { saveSpacing } from "./lib/schedule/spacing";
import { threadAction as actOnThread, ThreadBody } from "./lib/threads";

const decodeDecide = decodeLoose(DecideBody);
const decodeDefer = decodeLoose(DeferBody);
const decodeSave = decodeLoose(SaveBody);
const decodeThread = decodeLoose(ThreadBody);

/** Same body and result as `feed.decide`. */
export const decide = mutation({
  args: { body: v.any(), token: v.string() },
  handler: (ctx, { body, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) =>
        asResult(
          decodeDecide(body).pipe(
            Effect.flatMap((fields) => decideItem(fields, cfg)),
            Effect.flatMap((result) => handOff(result, cfg)),
          ),
        ),
      ),
    ),
});

/** Same body and result as `feed.defer`. */
export const defer = mutation({
  args: { body: v.any(), token: v.string() },
  handler: (ctx, { body, token }) =>
    runMutation(
      ctx,
      asOwner(token, () => asResult(Effect.flatMap(decodeDefer(body), deferItem))),
    ),
});

/** Same as `feed.restore`. */
export const restore = mutation({
  args: { id: v.string(), token: v.string() },
  handler: (ctx, { id, token }) =>
    runMutation(
      ctx,
      asOwner(token, () => asResult(restoreItem(id))),
    ),
});

/** Same body (`{ itemId, reason }`) and result as `rejections.save`. */
export const saveRejection = mutation({
  args: { body: v.any(), token: v.string() },
  handler: (ctx, { body, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) =>
        asResult(Effect.flatMap(decodeSave(body), (fields) => saveAndAnnounce(fields, cfg))),
      ),
    ),
});

/** Same as `requests.reorder`. */
export const reorder = mutation({
  args: { ids: v.any(), token: v.string() },
  handler: (ctx, { ids, token }) =>
    runMutation(
      ctx,
      asOwner(token, () => asResult(reorderPosts(jsonOf(ids)))),
    ),
});

/** Same as `requests.action`: cancel, retry, or reschedule a waiting post. */
export const requestAction = mutation({
  args: { action: v.string(), id: v.string(), scheduleAt: v.optional(v.any()), token: v.string() },
  handler: (ctx, { action, id, scheduleAt, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) =>
        asResult(
          Effect.tap(actOnRequest(action, id, jsonOf(scheduleAt), cfg), (result) => {
            const handedOff =
              result instanceof Object && "handedOff" in result && result.handedOff === true;
            if (action === "drop_quote" || (action === "retry" && !handedOff)) {
              return handOffRetry(id, cfg);
            }
            if (action === "reschedule") {
              return handOffQueued(id, cfg);
            }
            return Effect.void;
          }),
        ),
      ),
    ),
});

/** Same body and result as `threads.act`. */
export const threadAction = mutation({
  args: { body: v.any(), token: v.string() },
  handler: (ctx, { body, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) =>
        asResult(
          decodeThread(body).pipe(
            Effect.flatMap((fields) => actOnThread(fields, cfg)),
            Effect.flatMap((result) => handOff(result, cfg)),
          ),
        ),
      ),
    ),
});

/** Same as `requests.batch` (count clamped to 1..40, 10 when 0; text trimmed to 4000 characters). */
export const batch = mutation({
  args: { count: v.number(), images: v.any(), text: v.string(), token: v.string() },
  handler: (ctx, { count, images, text, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) =>
        Effect.flatMap(newBatch({ count, images: jsonOf(images), text }), (result) =>
          handOff(result, cfg),
        ),
      ),
    ),
});

/**
 * The Activity sheet's spacing: whole minutes from 30 to 360 (else a 400 refusal), answered as `{ ok, spacingMin }`.
 * A new gap re-packs the posts waiting on Schedule in the same mutation.
 */
export const setSpacing = mutation({
  args: { spacingMin: v.number(), token: v.string() },
  handler: (ctx, { spacingMin, token }) =>
    runMutation(
      ctx,
      asOwner(token, (cfg) => asResult(saveSpacing(spacingMin, cfg))),
    ),
});
