# How it works

One Next.js app on Vercel, with Convex for state and live updates and Vercel Blob for media:

| Part                 | Where                                                                               | Job                                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone and desktop UI | `src/app/page.tsx` over `src/composition`, `src/features`, `src/entities`, `src/ui` | React and shadcn/ui: swipe deck, sheets, grid, Activity, details (see [Front-end map](#front-end-map))                                                           |
| API                  | `src/app/api/**/route.ts` over `src/server/features/*`                              | Owner routes (session cookie), agent routes (bearer token) and the cron; each calls Convex through `src/server/integrations/convex/backend.ts`                   |
| Data and rules       | `convex/schema.ts`, `convex/lib/*`, `convex/*.ts`                                   | `items`, `decisions`, `requests`, `threads`, `rejectionReasons`, `kv`, `media`, `xPosts`, `pushSubscriptions`, `webhookDeliveries`; every rule that changes them |
| Live queries         | `convex/live.ts`, `src/entities/feed/remote/live.ts`                                | The feed, Activity and a details sheet, pushed to the phone over a websocket                                                                                     |
| Phone writes         | `convex/owner.ts`, `src/entities/feed/remote/writes.ts`                             | Swipes, Later, Undo, Restore, rejection reasons, reorder, Activity actions, threads, batches and the spacing setting, with the owner token                       |
| Agent webhooks       | `convex/lib/events.ts`, `convex/webhooks.ts`                                        | Signed, retried POSTs to your agent when you act on a card                                                                                                       |
| Publisher            | `src/server/features/publish/` + `convex/publisher.ts`                              | Sends due posts and threads to X; run by the Convex publish cron, Vercel cron, and `/api/follow-up` after a hand-off at hold/`runAt`                            |
| Scheduler            | `convex/lib/schedule/` + `convex/schedule.ts`                                       | Hot hours (`slots.ts`): next free slot in the window, spacing; when an approval goes out (`when.ts`)                                                             |
| X client             | `src/server/integrations/x/`, `src/server/features/x-account/`                      | OAuth 2.0 connect and token refresh, v2 media upload and `POST /2/tweets`, dry run                                                                               |
| Agent CLI            | `scripts/feed.mjs`, `scripts/publish-draft.mjs` over `scripts/lib/*.mjs`            | Publishes drafts from `pieces/`, reads and acks requests, settles rejection reasons                                                                              |

All code is Effect v4. Each runtime runs its Effects at one edge: `src/server/platform/effect/runtime.ts` (route handlers and `after()` work), `convex/lib/effect/run.ts` (Convex handlers), `src/integrations/effect/runtime.ts` (the phone) and `scripts/lib/main.mjs` (each CLI).

Your content agent calls the app; the app calls the agent only through the optional webhooks. The agent can run anywhere and requests wait while it is offline.

## Who can call what

- The browser talks to `/api/*` with the owner session cookie (writes must be same-origin). `GET /api/live/token` gives it two tokens for Convex, both signed with `CONVEX_SERVER_SECRET` and valid for an hour: a **view token** for the read-only queries in `convex/live.ts`, and an **owner token** for the mutations in `convex/owner.ts`. The owner token carries the server's settings (caption limit, hot hours, undo hold, default spacing, app URL), so a phone write never runs with a setting the browser chose. The phone renews both five minutes before they expire, when it comes back from the background close to that point, and when a live query fails.
- The agent talks to `/api/agent/*` and `/api/mcp` with `Authorization: Bearer $AGENT_TOKEN`.
- The Next.js server calls Convex with `CONVEX_SERVER_SECRET`, which every other public Convex function checks before anything else. The Convex URL being public exposes nothing.

## The flows

**A draft reaches your phone.** Your agent writes `pieces/<id>/meta.json` and maybe a media file, then runs `feed publish`. The CLI asks the app for a Blob upload token scoped to one pathname (`m/<id>-<mtime>.<ext>`), uploads straight to Blob, records it (`/api/agent/media/commit`), then upserts the item. The card appears on the phone at once (live query); with Web Push on, the phone also gets a notification.

**You swipe to post.** The phone calls one Convex mutation (`owner.decide`, with the owner token; `POST /api/decide` runs the same rule through `feed.decide`). It records the decision and a `post` request with a run time and a mode: `auto` (next hot-hours slot), `at` (your time) or `now` (30-second undo window), and queues a `piece_approved` webhook. The card leaves the deck at once (an optimistic update of the live feed). Each sheet opening sends a fresh idempotency key, so a phone retry after a network drop returns the first request instead of queueing a second post. The same mutation schedules a Convex hand-off (`convex/lib/handoff.ts`) for every new post: at the undo hold for `now`, or at `runAt` for `auto` / `at`. When it fires, Convex calls `POST /api/follow-up` with `CONVEX_SERVER_SECRET` and the server publishes just that request, whether or not the phone is still open. The phone also calls the route right away for `now` as a faster path; publishing claims the request, so it goes out once. A Convex cron every 5 minutes POSTs `/api/cron/publish` (same secret) as a backstop for migrated or missed rows, stale claims and failed relays.

**The publisher posts.** Claim (queued → claimed with a lock token). A **quote post** never calls X: self-serve X API plans refuse `quote_tweet_id`, so the request and decision move to `awaiting_owner`, a `quote_ready` webhook goes out, and a Web Push opens `/?handoff=<requestId>` in the PWA. From that hand-off sheet you post in the X app (Web Share with the image when the OS allows it, otherwise the public intent URL), then mark it posted (optional X link), drop the quote and send automatically, or cancel. Until then it is not retried and not treated as failed. Non-quote singles and all threads keep the automatic path: upload media to X if any (status `posting`, "Uploading media to X"), then the commit point: one mutation that checks the request is still ours and inserts the `xPosts` ledger row as `pending`. Then `POST /2/tweets`. Success marks the ledger `posted` and the request, decision and thread `posted` with the tweet id and link, and queues `piece_posted`. See README "Never posting twice" for the failure rules. Thread parts never send a quote; quote metadata on a piece used in a thread is ignored (same as before).

**You undo a post.** Undo cancels while the request is queued, claimed or uploading media; the publisher's commit then finds it canceled and stops. Once the ledger row exists the call is in flight and Undo answers "too late". An undone post returns to the feed with the caption you wrote, and the agent gets `decision_undone`.

**You send a card back for regeneration.** The pencil records an `edit` request with your guidance and optional reference images, and queues `regeneration_requested`. The card stays in the feed, last, with a live banner: **Sent to your agent** → **In progress** (the agent claimed it) → back at the top tagged **Updated** with a "revised" toast when the new version lands. New edit requests set `planRequired: true` and store a `baseline` snapshot of the card. While that flag is set, `POST /api/agent/items` (and `feed publish`) must include a `changePlan` that names keep / edit / rewrite for every part (title, caption, each `alts` slot, image, thumb, source, numbers, quote, kind, aspect). The server compares the publish to the baseline: a kept part that changed (including a kept caption moved to another slot), or an edit/rewrite that came back identical, is refused with an error that names the part. Image identity uses the media `etag` (same bytes under a new key are not a change). Planning rule for the agent: praised or unmentioned parts are kept word for word in the same position; wording complaints get the smallest edit; ambiguity resolves to keep. Edit requests opened before this shipped lack `planRequired` and keep the old publish path. The revision has landed when any of these happens, all in one mutation: the agent publishes under a valid plan, publishes changed content on a legacy request, publishes the same version after picking the request up (with a keep-all plan when required), or marks the request `done` (`feed ack <id> done`, `/api/agent/status`, MCP `ack_request`). An unchanged publish while still `queued` does not land the revision. When a plan was enforced, the card's **Updated** badge also shows what changed and what was kept, and changed caption proposals are marked in the post sheet. From the banner you can change your guidance (a new request replaces the old one) or cancel the regeneration. Posting or skipping the old version cancels it too.

**You skip a card.** The skip is recorded at once and `piece_rejected` goes out. A full-screen sheet then asks **Why skip?** (Cancel / Save stay in a sticky top bar so they stay tappable above the iOS keyboard). A reason you save (there, or later from Skipped) is stored `open` and sent as a second `piece_rejected` with the `reason`. Your agent reads open reasons (`GET /api/agent/rejections`, `feed rejections`), absorbs them, and settles them (`POST /api/agent/rejections/settle`, `feed settle`) with a note. Skipped shows each reason with its **open** or **settled** badge and the settlement note.

**Connecting X.** Connect X (`/api/x/connect`, owner only) stores a PKCE verifier under a random one-time `state` in `kv` and redirects to X. `/api/x/callback` takes that state back (10 minutes, single use), exchanges the code, reads `/2/users/me`, and stores the encrypted tokens in `kv` `x_oauth`. Tokens are sealed with a key from `SESSION_SECRET` on the Next.js server; Convex only ever sees the sealed strings. Refreshes take a 30-second lease in `kv`, so overlapping runs refresh once (X refresh tokens are single use).

**Hot hours.** See README. Auto-scheduled posts are re-checked when due and moved if something went out too recently or the slot passed outside the window.

**You post a thread.** Parts post in order, each a reply to the one before; each part has its own ledger row and its tweet id is saved in `threads.parts` as soon as it's up. A thread with parts already on X can't go back to a draft: Undo stops the rest and Retry finishes it. A run that nears its time limit requeues the thread to continue.

**A batch.** The plus button records a `batch` request with your brief and optional images. With `PIPELINE_WEBHOOK_URL` set, edit and batch requests are also POSTed there (the T3 Code task format) and marked `sent`: the mutation that records one answers `relay: true` and schedules the Convex hand-off, which asks `POST /api/follow-up` to relay it. Failed relays retry from the cron. Your agent can poll `GET /api/agent/pending`, claim, and ack `working` → `done` or `failed`.

**Live updates.** The phone subscribes to `live.feed` over Convex's websocket: every change to a card, decision, request or thread pushes a new snapshot within a moment, with health and counts. The deck's order is always the live feed's; only the card in use (being dragged, held by its open sheet, or opened from the grid) is pinned in front, so it never changes under your thumb. The phone has no polling fallback: while Convex is unreachable the top bar shows it offline. `GET /api/pulse` stays for other clients.

The app warns at the top when posts are overdue and the publisher hasn't run for 20 minutes (check the cron), or when edit/batch requests are waiting and neither a webhook nor your agent has picked them up.

## Agent webhooks

Set `AGENT_WEBHOOK_SECRET` on the Convex deployment. Events go to `AGENT_WEBHOOK_URL`, which defaults to the CMO agent's automation (`https://api2.cursor.sh/automations/webhook/1f9929fd-04dc-59cc-917a-3786b139cbe4`); set it to send them elsewhere. Each event is a JSON POST:

```
Content-Type: application/json
X-Swipe-Feed-Event: regeneration_requested
X-Swipe-Feed-Delivery: <delivery id>
X-Swipe-Feed-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(AGENT_WEBHOOK_SECRET, "<t>.<raw body>")>
```

```json
{
  "event": "regeneration_requested",
  "timestamp": "2026-12-21T14:33:56.441Z",
  "pieceId": "012-effect-cluster",
  "slug": "012-effect-cluster",
  "num": 12,
  "title": "Effect Cluster",
  "requestId": "7982b4f9-…",
  "note": "make it a trade-off matrix",
  "status": "queued",
  "appUrl": "https://your-app.vercel.app"
}
```

| Event                    | When                                                                              | Extra fields                                                   |
| ------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `regeneration_requested` | A card or thread is sent back with guidance                                       | `requestId`, `note`, `status: "queued"`                        |
| `piece_rejected`         | A card is skipped (thread: `status: "skipped"`), and again when a reason is added | `status: "open"`, `reason` when given                          |
| `piece_approved`         | A post or thread is approved                                                      | `requestId`, `status` (`queued` for Now, `scheduled`), `runAt` |
| `piece_posted`           | The publisher put it on X, or you marked a quote hand-off as posted               | `requestId`, `status: "posted"`, `url` (none in dry run)       |
| `quote_ready`            | A quote post is waiting for you to post it in the X app                           | `requestId`, `status: "awaiting_owner"`                        |
| `decision_undone`        | You undid a skip, an approval or a regeneration                                   | `requestId`, `status: "draft"`                                 |

`pieceId` and `slug` are the draft's id (its `pieces/` folder name); threads use `thread:<id>` and the thread id. Verify a delivery by recomputing the HMAC over `"<t>.<raw body>"` with your secret and comparing it to `v1` (constant time), and reject old `t` values if you want replay protection.

The event row is written in the same mutation as your action, so it is never lost. Delivery runs right away; a non-2xx answer or a network error is retried after 10 s, 30 s, 2 min, 10 min, 30 min and 2 h, then the row is marked `failed` with the last error. A cron re-sends deliveries whose action never ran. Without the secret, deliveries are marked `skipped` with the reason and nothing is sent: webhooks are never sent unsigned. `GET /api/agent/webhooks?status=failed` lists deliveries; `POST /api/agent/webhooks/redeliver {id}` sends one again.

## Request statuses

Posts and threads: `queued` → `claimed` → `posting` → `posted`, or `failed`, or `canceled`. Quote singles divert after claim to `awaiting_owner` (owner posts in X); from there: mark posted → `posted`, drop quote → `queued` (then the automatic path), or cancel. Scheduled posts and retries wait as `queued` with a later run time. `GET /api/agent/queue` also lists `awaiting_owner` rows.
Edit and batch: `queued` → `sent` (webhook) or `claimed` (agent) → `working` → `done` or `failed`; `canceled` when you cancel or replace it.
A thread row is `draft`, `queued`, `posting`, `posted`, `failed`, `skipped` or `split` (deleted).
A rejection reason is `open` until the agent settles it, then `settled` with `settledAt` and an optional `settlementNote`.

## API

Owner routes (session cookie; non-GET calls must come from the same origin). The phone writes through the `convex/owner.ts` mutations instead of the write routes below; each mutation answers what its route answers, and the routes stay for other clients:

| Route                                                                                                   | Purpose                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/feed`                                                                                         | Undecided items, cards out for regeneration and drafted threads, health, counts, caption limit, schedule settings, the Convex URL                                                                                                                              |
| `GET /api/live/token`                                                                                   | `{ convexUrl, expiresAt, token, ownerToken }`: the one-hour view token for the live queries and the owner token for the `owner` mutations                                                                                                                      |
| `POST /api/follow-up`                                                                                   | `{requestId, publish?, relay?, runAt?}` after a phone write (owner cookie, or `Authorization: Bearer $CONVEX_SERVER_SECRET` from the Convex hand-off): publish a "Post now" once its undo window ends (`runAt`), relay to the pipeline webhook; answers `{ok}` |
| `GET /api/pulse`                                                                                        | Change signatures and health, for clients without a live connection (the phone does not poll it)                                                                                                                                                               |
| `GET /api/activity`                                                                                     | Recent requests                                                                                                                                                                                                                                                |
| `GET /api/item?itemId=` / `?requestId=` / `?threadId=`                                                  | One card or request with its decision, request and where it is now (the phone's details sheet reads `live.detail`)                                                                                                                                             |
| `GET /api/next-slot`                                                                                    | When Schedule would post right now                                                                                                                                                                                                                             |
| `POST /api/decide`                                                                                      | `{id, action}`: `post` with `caption`, `when` (`auto`/`at`/`now`), `scheduleAt`, `quoteUrl`, `key`; `pass` with optional `reason`; `edit` with `note`, `images`; `undo`                                                                                        |
| `POST /api/rejection`                                                                                   | `{itemId, reason}`: add or change the reason on a skipped card (reopens it as `open`)                                                                                                                                                                          |
| `POST /api/thread`                                                                                      | `{action}`: `make` from `itemIds`, then by thread `id`: `save`, `post` (with `when`), `undopost`, `skip`, `undoskip`, `defer`, `edit`, `split`                                                                                                                 |
| `POST /api/reorder`                                                                                     | `{ids}`: waiting posts in a new order; they keep the same set of times                                                                                                                                                                                         |
| `POST /api/settings`                                                                                    | `{spacingMin}`: the gap between posts, 30 to 360 minutes                                                                                                                                                                                                       |
| `POST /api/defer`                                                                                       | Move a card to the back, or undo that                                                                                                                                                                                                                          |
| `GET /api/skipped`, `POST /api/restore`                                                                 | List skipped drafts with their reasons, restore one                                                                                                                                                                                                            |
| `POST /api/batch`                                                                                       | `{text, count, images}`: request new drafts                                                                                                                                                                                                                    |
| `POST /api/request`                                                                                     | `{id, action}`: `cancel` (undo), `retry`, `reschedule`, `handoff`, `mark_posted` (X link in `scheduleAt`: optional for `awaiting_owner`, required for failed quote posts; any `x.com/<owner>/status/<id>`), `drop_quote`                                      |
| `POST /api/upload`                                                                                      | Blob client-upload token for a reference image                                                                                                                                                                                                                 |
| `GET /api/media/<key>`                                                                                  | Media and reference images (owner or agent), with range requests                                                                                                                                                                                               |
| `GET /api/push/status`, `GET /api/push/vapid`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe` | Web Push                                                                                                                                                                                                                                                       |
| `POST /api/auth/login`, `POST /api/auth/logout`                                                         | Passcode sign-in                                                                                                                                                                                                                                               |
| `GET /api/x/connect`, `GET /api/x/callback`                                                             | Connect X (OAuth 2.0 with PKCE); the callback is matched by its one-time state                                                                                                                                                                                 |
| `GET /api/x/status`, `POST /api/x/disconnect`                                                           | Connected account; forget it and revoke its tokens                                                                                                                                                                                                             |

Agent routes (`Authorization: Bearer $AGENT_TOKEN`):

| Route                                                                                      | Purpose                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/agent/items`, `GET /api/agent/items`, `GET/PATCH/DELETE /api/agent/items/<id>`  | Upsert drafts (answers `{added, updated, landed}`); while a `planRequired` edit is open the upsert must include `changePlan` or it is refused; list (filter `batch`/`status`); read; partially update caption/alts/quote/title/numbers/source/`scheduled_at`/decision (`pass`\|`undo`\|`posted`\|null; `posted` + `tweetUrl` records a failed/waiting quote without X API or push); delete drafts |
| `GET /api/agent/queue`                                                                     | Queued/scheduled posts in order, with local slot times                                                                                                                                      |
| `POST /api/mcp` (also `GET`)                                                               | Streamable HTTP MCP (JSON-RPC): `list_items`, `get_item`, `update_item`, `delete_item`, `list_queue`, `get_x_status`, `list_rejections`, `settle_rejections`, `list_pending`, `ack_request` |
| `GET /api/agent/media-keys`, `POST /api/agent/media/token`, `POST /api/agent/media/commit` | Media already stored; upload token; record an upload                                                                                                                                        |
| `GET /api/agent/pending`, `POST /api/agent/claim`, `POST /api/agent/status`                | Edit and batch requests: list (includes `card` with note + numbered captions, and `planRequired`), take, ack (`done` on an edit puts the card back at the top)                             |
| `GET /api/agent/rejections?status=open\|settled\|all`, `POST /api/agent/rejections/settle` | Rejection reasons with the card's context; settle by rejection id or item id, with an optional `note`                                                                                       |
| `GET /api/agent/request/<id>`, `POST /api/agent/cancel`                                    | A request's status; cancel one                                                                                                                                                              |
| `POST /api/agent/thread`, `GET /api/agent/thread/<id>`, `POST /api/agent/thread-split`     | Draft, read or split a thread                                                                                                                                                               |
| `GET /api/agent/webhooks`, `POST /api/agent/webhooks/redeliver`                            | Agent webhook deliveries; send one again                                                                                                                                                    |
| `POST /api/agent/heartbeat`                                                                | Tell the app the agent is alive                                                                                                                                                             |
| `GET /api/agent/ledger`                                                                    | What went out to X, keyed by caption hash                                                                                                                                                   |

Cron: `GET`/`POST /api/cron/publish` with `Authorization: Bearer $CRON_SECRET` (Vercel) or `$CONVEX_SERVER_SECRET` (Convex `handoff.kickPublish` every 5 minutes).

## Front-end map

The phone is React with shadcn/ui components (`components.json`, style `radix-nova`, Tailwind v4 in `src/app/globals.css`). `src/app/page.tsx` only re-exports the feed page from `src/composition`. Each layer imports only the layers below it, in this order (the `frontend-layers` lint checks it):

| Layer               | What it holds                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/`          | Next.js route files: the page, login, icons, manifest, `globals.css`, and the one-line `api/**/route.ts` handlers                                                         |
| `src/composition/`  | The live Convex provider, the owner gate, the root shell, and the feed and login pages that wire the features together                                                    |
| `src/features/`     | `deck` (card stack, swipes, desktop grid at 900 px and wider, arrow keys), `post`, `compose`, `skipped`, `activity`, `details`, `threads`, `account`, `health`, `sign-in` |
| `src/entities/`     | `feed`, `account`, `session`, `settings`, `media`: the decoded models, their views, and the `remote/` data sources (live queries, owner mutations, the few HTTP calls)    |
| `src/modules/`      | Device helpers (haptics, media queries, the iOS home-screen full-screen guard, visual-viewport pin + keyboard inset), gestures and springs, image shrinking, the overlay panel, time formats |
| `src/integrations/` | `convex`: the live session (token pair, renewal) and the query and mutation wrappers; `effect`: the browser runtime and the JSON HTTP client                              |
| `src/ui/`           | The shadcn/ui components, kept in their upstream shape                                                                                                                    |

Swipes: left or right past 70 px skips or posts (a quick flick counts from less); up from the media past 80 px is Later; mouse drags select text, so on desktop the buttons and arrow keys decide. Every Activity row opens its details sheet, which updates live and offers what you can do next.
