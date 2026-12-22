# Autonomous Decisions — quote-handoff

## AD-quote-handoff-1 (out-of-bounds)

- **Q:** Full requirements-grill vs compile from the delivery brief?
- **A:** Compile Architecture/SPEC/PLAN from the brief; skip grill rounds; `planning-only` backlog.
- **Evidence:** Brief names outcomes, constraints, acceptance, migration, and agent compatibility.
- **Reverse:** Discard compiled artifacts; run full grill.

## AD-quote-handoff-2 (in-bounds)

- **Q:** Thread parts that carry quote metadata on their source item?
- **A:** Unchanged: thread publisher never sends `quote_tweet_id`. Quote on an item is single-post only; ignored on the thread path (no silent 403).
- **Evidence:** `src/server/features/publish/thread.ts` has no quote field; `threadPartValidator` has no quote.

## AD-quote-handoff-3 (in-bounds)

- **Q:** Status name for waiting on the owner?
- **A:** `awaiting_owner` on `decisions.status` and `requests.status` (existing string fields; no schema migration).
- **Evidence:** Statuses are free strings today; agent clients that ignore unknown values stay compatible.

## AD-quote-handoff-4 (in-bounds)

- **Q:** Fewest-tap open path in iOS standalone PWA?
- **A:** Primary: Web Share Level 2 with image `File` + text (caption + quote URL) when `navigator.canShare({ files })`. Fallback: open `https://x.com/intent/post?text=&url=` (caption + quote link; image not attachable). Secondary: Copy caption / Save image.
- **Evidence:** Public Web Share / X intent docs; intent cannot attach media.

## AD-quote-handoff-5 (in-bounds)

- **Q:** Failed quote posts (e.g. card #29 403) and already-queued quote posts (#18)?
- **A:** Queued: divert at publish time before any X call. Failed with quote: owner action “Hand off” → `awaiting_owner` (no X). Same hand-off view.
- **Evidence:** User asked both paths explicitly; never post via API for quotes.

## AD-quote-handoff-6 (in-bounds)

- **Q:** Webhook event for hand-off?
- **A:** New event `quote_ready` (additive). Existing events unchanged. Payload includes `requestId`, `status: awaiting_owner`.
- **Evidence:** Keep agent contract compatible; additive events are safe.

## AD-quote-handoff-7 (in-bounds)

- **Q:** Owner already posted #29 by hand — auto hand-off/notify after deploy? Mark failed quote-403 as posted?
- **A:** No migrate/auto hand-off: failed quote rows stay `failed` until owner/agent acts. `mark_posted` accepts `failed` (quote) with required X status URL (any `x.com/<owner>/status/<id>`, scheme optional) in the app and via agent `PATCH …/items/<id>` `{ decision: "posted", tweetUrl }`. No `quote_ready`/push on mark_posted.
- **Evidence:** User update 2026-12-22; URL https://x.com/stefangarofalo/status/2135393022338855171 for request `93e5d5bf-7537-498a-8f09-97d5fdd06837`.
