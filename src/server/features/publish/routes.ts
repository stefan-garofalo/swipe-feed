// /api/cron/publish (Vercel Cron) and /api/follow-up (the phone, after a write it made straight to Convex).
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { XApi } from "../../integrations/x/client";
import { decodeBody } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { cronRoute, ownerOrConvexRoute } from "../../platform/http/route";
import { relayPending } from "../relay/operations";
import { followUp } from "./follow-up";
import { publishDue } from "./publisher";
import { FollowUpBody } from "./schemas";

/** The cron run stops starting new requests this long after it began (maxDuration is 300 s). */
const CRON_BUDGET_MS = 270_000;

/**
 * Vercel Cron (vercel.json, `$CRON_SECRET`) or the Convex publish cron (`kickPublish`, `$CONVEX_SERVER_SECRET`) call
 * this. Publishes due posts and threads, recovers runs that died mid-flight, and retries webhook relays.
 */
export const cronPublishRoute = cronRoute(() =>
  Effect.gen(function* () {
    const x = yield* XApi;
    const start = yield* Clock.currentTimeMillis;
    const [ran, relayed] = yield* Effect.all(
      [publishDue({ deadline: start + CRON_BUDGET_MS }), relayPending],
      { concurrency: 2 },
    );
    const end = yield* Clock.currentTimeMillis;
    return json({
      dryRun: x.dryRun,
      ms: end - start,
      ok: true,
      ran: ran.map(({ id, outcome }) => ({ id, outcome })),
      relayed,
    });
  }),
);

/**
 * After a write the phone made straight to Convex: publish a "Post now" once its undo hold is over and relay edit or
 * batch requests, after this response (the same work the server routes schedule themselves). Convex calls it for every
 * such write (convex/lib/handoff.ts); the phone's own call for a "Post now" is a faster path, and publishing claims
 * the request, so it goes out once.
 */
export const followUpRoute = ownerOrConvexRoute((request: Request) =>
  Effect.gen(function* () {
    const work = yield* decodeBody(FollowUpBody, request);
    yield* followUp(work);
    return json({ ok: true });
  }),
);
