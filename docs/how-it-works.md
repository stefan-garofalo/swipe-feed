# How it works

One Next.js app on Vercel, with Postgres for state and Blob for media:

| Part | Where | Job |
|---|---|---|
| Phone and desktop UI | `src/components/FeedApp.tsx`, `src/client/feed-app.ts`, `app/feed.css` | Swipe UI, sheets, grid, live updates |
| API | `app/api/**/route.ts` over `src/lib/feed/*` | Owner routes (session cookie) and agent routes (bearer token) |
| Publisher | `src/lib/publish/publisher.ts` | Sends due posts and threads to X; run by the cron and right after a "Post now" undo window |
| Scheduler | `src/lib/schedule/` | Hot hours: next free slot in the window, spacing |
| X client | `src/lib/x/` | OAuth 2.0 connect and token refresh, v2 media upload and `POST /2/tweets`, dry run |
| Database | `src/lib/db/schema.ts`, `drizzle/` | `items`, `decisions`, `requests`, `threads`, `kv`, plus `media` and `x_posts` |
| Agent CLI | `scripts/feed.mjs`, `scripts/publish-draft.mjs` | Publishes drafts from `pieces/`, reads and acks requests |

Your content agent always calls the app, never the other way round (except the optional webhook), so it can run anywhere and requests simply wait while it's offline.

## The flows

**A draft reaches your phone.** Your agent writes `pieces/<id>/meta.json` and maybe a media file, then runs `feed publish`. The CLI asks the app for a Blob upload token scoped to one pathname (`m/<id>-<mtime>.<ext>`), uploads straight to Blob, records it (`/api/agent/media/commit`), then upserts the item. A changed file or `meta.json` is a new version; if you had asked for an edit, the card comes back tagged Updated and the edit request closes.

**You swipe to post.** The app records a decision and a `post` request with a run time and a mode: `auto` (next hot-hours slot), `at` (your time) or `now` (30-second undo window). Each sheet opening sends a fresh idempotency key, so a phone retry after a network drop returns the first request instead of queueing a second post. A `now` post is published by the same function once the window ends (`after()`); scheduled ones by the cron.

**The publisher posts.** Claim (queued → claimed with a lock token), upload media to X if any (status `posting`, "Uploading media to X"), then the commit point: a transaction that locks the request row, checks it's still ours, and inserts the `x_posts` ledger row as `pending`. Then `POST /2/tweets`. Success marks the ledger `posted` and the request, decision and thread `posted` with the tweet id and link. See README "Never posting twice" for the failure rules.

**You undo a post.** Undo cancels while the request is queued, claimed or uploading media; the publisher's commit then finds it canceled and stops. Once the ledger row exists the call is in flight and Undo answers "too late". An undone post returns to the feed with the caption you wrote.

**Connecting X.** Connect X (`/api/x/connect`, owner only) stores a PKCE verifier under a random one-time `state` in `kv` and redirects to X. `/api/x/callback` takes that state back (10 minutes, single use), exchanges the code, reads `/2/users/me`, and stores the encrypted tokens in `kv` `x_oauth`. The publisher asks the token store for an access token only when it actually sends something; with `X_DRY_RUN=true` it never does.

**Hot hours.** See README. Auto-scheduled posts are re-checked when due and moved if something went out too recently or the slot passed outside the window.

**You post a thread.** Parts post in order, each a reply to the one before; each part has its own ledger row and its tweet id is saved in `threads.parts` as soon as it's up. A thread with parts already on X can't go back to a draft: Undo stops the rest and Retry finishes it. A run that nears its time limit requeues the thread to continue.

**You ask for changes or a batch.** The app records an `edit` or `batch` request, with optional reference images (uploaded from the phone straight to Blob under `refs/`). With `PIPELINE_WEBHOOK_URL` set, it is POSTed there right away and marked `sent`; failed relays retry from the cron. Your agent can also poll `GET /api/agent/pending`, claim, and ack `working` → `done` or `failed`.

**Live updates.** While visible, the app calls `GET /api/pulse` every 3 seconds: a short signature of the feed and requests, plus counts and health. Only when the feed signature changes does it fetch `/api/feed` and merge. The front card never changes under your thumb; merges wait during a drag, swipe or open sheet; a card you just swiped stays out for 20 seconds.

The app warns at the top when posts are overdue and the publisher hasn't run for 20 minutes (check the cron), or when edit/batch requests are waiting and neither a webhook nor your agent has picked them up.

## Request statuses

Posts and threads: `queued` → `claimed` → `posting` → `posted`, or `failed`, or `canceled`. Scheduled posts and retries wait as `queued` with a later run time.
Edit and batch: `queued` → `sent` (webhook) or `claimed` (agent) → `working` → `done` or `failed`.
A thread row is `draft`, `queued`, `posting`, `posted`, `failed`, `skipped` or `split` (deleted).

## API

Owner routes (session cookie; non-GET calls must come from the same origin):

| Route | Purpose |
|---|---|
| `GET /api/feed` | Undecided items and drafted threads, health, counts, caption limit, schedule settings |
| `GET /api/pulse` | Change signatures and health, for live updates |
| `GET /api/activity` | Recent requests |
| `GET /api/next-slot` | When Schedule would post right now |
| `POST /api/decide` | `{id, action}`: `post` with `caption`, `when` (`auto`/`at`/`now`), `scheduleAt`, `quoteUrl`, `key`; `pass`; `edit` with `note`, `images`; `undo` |
| `POST /api/thread` | `{action}`: `make` from `itemIds`, then by thread `id`: `save`, `post` (with `when`), `undopost`, `skip`, `undoskip`, `defer`, `edit`, `split` |
| `POST /api/reorder` | `{ids}`: waiting posts in a new order; they keep the same set of times |
| `POST /api/settings` | `{spacingMin}`: the gap between posts, 30 to 360 minutes |
| `POST /api/defer` | Move a card to the back, or undo that |
| `GET /api/skipped`, `POST /api/restore` | List skipped drafts, restore one |
| `POST /api/batch` | `{text, count, images}`: request new drafts |
| `POST /api/request` | `{id, action}`: `cancel` (undo), `retry`, `reschedule` |
| `POST /api/upload` | Blob client-upload token for a reference image |
| `GET /api/media/<key>` | Media and reference images (owner or agent), with range requests |
| `POST /api/auth/login`, `POST /api/auth/logout` | Passcode sign-in |
| `GET /api/x/connect`, `GET /api/x/callback` | Connect X (OAuth 2.0 with PKCE); the callback is matched by its one-time state |
| `GET /api/x/status`, `POST /api/x/disconnect` | Connected account; forget it and revoke its tokens |

Agent routes (`Authorization: Bearer $AGENT_TOKEN`):

| Route | Purpose |
|---|---|
| `POST /api/agent/items`, `GET /api/agent/items`, `GET/PATCH/DELETE /api/agent/items/<id>` | Upsert drafts; list (filter `batch`/`status`); read; partially update caption/alts/quote/title/numbers/source/`scheduled_at`/decision; delete drafts |
| `GET /api/agent/queue` | Queued/scheduled posts in order, with `Europe/Rome` slot times |
| `POST /api/mcp` (also `GET`) | Streamable HTTP MCP (JSON-RPC): `list_items`, `get_item`, `update_item`, `delete_item`, `list_queue`, `get_x_status` |
| `GET /api/agent/media-keys`, `POST /api/agent/media/token`, `POST /api/agent/media/commit` | Media already stored; upload token; record an upload |
| `GET /api/agent/pending`, `POST /api/agent/claim`, `POST /api/agent/status` | Edit and batch requests: list, take, ack |
| `GET /api/agent/request/<id>`, `POST /api/agent/cancel` | A request's status; cancel one |
| `POST /api/agent/thread`, `GET /api/agent/thread/<id>`, `POST /api/agent/thread-split` | Draft, read or split a thread |
| `POST /api/agent/heartbeat` | Tell the app the agent is alive |
| `GET /api/agent/ledger` | What went out to X, keyed by caption hash |

Cron: `GET /api/cron/publish` with `Authorization: Bearer $CRON_SECRET`.

## Front-end map

React renders the markup in `FeedApp.tsx` once; `startFeed()` in `src/client/feed-app.ts` drives it directly, as the old single-file app did, and returns a cleanup function.

| Code | What it does |
|---|---|
| `load`, `render`, `cardEl` | First load and drawing the front and back cards |
| `renderGrid`, `pick`, `unpick` | Desktop grid (900 px and wider): a tile action moves its item to the front and reuses the card actions |
| the `keydown` handlers | Arrow keys on desktop, ignored while typing, with a sheet open, with a modifier key, or on key repeat |
| `attachDrag` | Touch and pen: left or right past 70 px skips or posts; up from the media past 80 px is later. Mouse drags select text |
| `openPost`, `setWhen`, `useOption` | Post sheet: Schedule / Pick time / Now, caption chips, notes, quote link |
| `pulse`, `mergeFeed` | Live updates |
| `makeThread`, `openThread` | The Make a thread sheet and the thread editor |
| `openAct`, `dragRow`, `stepSpacing` | Activity: requests, drag to reorder, gap between posts |
