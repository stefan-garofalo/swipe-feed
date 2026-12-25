# Swipe Feed

A phone app for reviewing drafted posts for X, set up for [@stefangarofalo](https://x.com/stefangarofalo). An AI agent makes drafts, you swipe, and the server posts to X through the X API (OAuth 2.0) inside your hot hours. Everything updates live (Convex), and your agent hears about every decision through signed webhooks. No Mac, no browser automation.

- **Swipe right:** post. **Schedule** (the default) picks the next free slot in 15:00–19:00 Europe/Rome, at least 2 h 30 min after any other post. **Pick time** takes any time; **Now** posts after a 30-second undo window. The caption box is editable, caption options show as chips, and an X post link makes it a quote post. Quote posts cannot go out through the self-serve X API: at the scheduled time you get a push, open a hand-off sheet in the PWA, and post in the X app (then mark it posted, drop the quote to send automatically, or cancel). A quote that already failed with the old API 403 stays failed until you mark it posted with its `x.com/<you>/status/<id>` link (app or agent `PATCH` with `decision: "posted"` + `tweetUrl`) or hand it off — deploy does not auto-notify.
- **Swipe left:** skip, with an optional reason for your agent (`open` until it settles it). Skipped drafts can be restored.
- **Swipe up:** later.
- **Pencil:** send the card back for regeneration with your guidance (and reference images if you like). The card stays in the feed with a live status, **Sent to your agent** → **In progress**, and comes back to the top tagged Updated when the revision lands.
- **Plus:** ask your agent for a new batch.
- **Make a thread:** tick several drafts, then edit, reorder and post them as one X thread.
- **Undo:** works until the post is handed to X, even while media is uploading. A thread that is partly up stops instead; Retry finishes it.
- **Activity:** every request, live. Tap any row for its details sheet: the card, where it is now, and what you can do next (including opening it in the feed).

On a desktop browser there is also a grid view of every draft, and the arrow keys work: left skips, right posts, up is later, down is edit. On iPhone, add it to the home screen for a full-screen app.

```
 your content agent ──> pieces/NNN/meta.json + media
                              │  node scripts/feed.mjs publish NNN
                              ▼
 Phone app  ── tokens, follow-up ──>  Next.js on Vercel  ──>  X API v2 (OAuth 2.0)
   │   ▲                                 │   ▲              posts, media, quotes, threads
   │   │ live queries                    │   └── edit / batch requests: GET /api/agent/pending
   │   │                                 │       Vercel Cron: GET /api/cron/publish
   ▼   │ owner writes                    ▼
  Convex  <──────────────────────────────┘
  (data, rules, live queries) ──> signed agent webhooks (AGENT_WEBHOOK_URL)
  Vercel Blob: media
```

The phone reads Convex live and writes to it directly, with short-lived tokens from the app; the server calls Convex for everything else. [docs/how-it-works.md](docs/how-it-works.md) has the parts, the flows and the API.

The repo also has an analytics app for your own X posts ([analytics/](analytics)) and an Android wrapper ([android/](android)). It doesn't include a content pipeline: anything that produces a media file (or just text) and a `meta.json` works. [skills/stefan-x-playbook](skills/stefan-x-playbook/SKILL.md) is the brief for your drafting agent.

## Deploy on Vercel

1. **Import the repo** in Vercel. The Next.js app is at the root; no settings to change.
2. **Add Convex**: create a project at [convex.dev](https://convex.dev) (or add the Convex integration in Vercel's Marketplace). In the Convex dashboard, Settings > Deploy keys, create a **production deploy key** and set it in Vercel as `CONVEX_DEPLOY_KEY` (Production; add a preview deploy key for Preview if you use previews). [vercel.json](vercel.json) builds with `node scripts/vercel-build.mjs`: with `CONVEX_DEPLOY_KEY` set it runs `npx convex deploy --cmd 'npm run build'`, which pushes the schema and functions and sets `NEXT_PUBLIC_CONVEX_URL` for the build; without it, a plain `npm run build`.
3. **Add a Blob store** (Project > Storage > Blob). Connecting it sets `BLOB_READ_WRITE_TOKEN`. A private store is the default (`BLOB_ACCESS=private`); media is then served only through the signed-in `/api/media/...` route.
4. **Set the environment variables** from [.env.example](.env.example) in Vercel: at least `OWNER_PASSCODE`, `SESSION_SECRET`, `AGENT_TOKEN`, `CRON_SECRET`, `CONVEX_SERVER_SECRET`, and `X_DRY_RUN=true` for the first run. Then set the [Convex environment](#convex-environment) (the same `CONVEX_SERVER_SECRET`, and the agent webhook).
5. **Deploy**, open the URL, sign in with your passcode, and on iPhone use Share > Add to Home Screen.
6. **Try a draft**: put `FEED_URL` and `AGENT_TOKEN` in `.env` on your machine and run `node scripts/feed.mjs publish example-still`.
7. **Test posting without posting**: with `X_DRY_RUN=true`, swipe right and choose Now. Activity shows "Dry run: nothing sent to X". The top bar shows a DRY RUN tag while it's on. No X tokens are needed for this.
8. **Moving from Neon?** Copy the old data across once with [the import script](#migrating-from-neon) before you switch the domain over.
9. **Go live**: set up the X app (below), add `X_CLIENT_ID` and `X_CLIENT_SECRET`, set `X_DRY_RUN=false` and redeploy. Then tap **Connect X** in the top bar (or Activity > X account) and authorize @stefangarofalo. Activity shows "Connected as @stefangarofalo".

### Scheduled posting

Scheduled posts publish on time through Convex: approving with Schedule or a picked time schedules a hand-off at `runAt`, and `convex/crons.ts` also POSTs `/api/cron/publish` every 5 minutes as a backstop (stale claims, missed rows, failed relays). Set `APP_URL` on the Convex deployment to your public origin (or approve once from the phone so the origin is stored). The kick uses `Authorization: Bearer $CONVEX_SERVER_SECRET`.

[vercel.json](vercel.json) still runs `GET /api/cron/publish` once a day (`0 14 * * *`) on Hobby as a spare belt; Vercel sends `Authorization: Bearer $CRON_SECRET`. "Post now" does not wait for either cron: after the phone records it, Convex (and the phone as a faster path) calls `POST /api/follow-up`, which publishes once the undo window ends.

### Hot hours

**Schedule** never picks a time outside `POST_WINDOW_START`–`POST_WINDOW_END` in `POST_TIMEZONE` (15:00–19:00 Europe/Rome by default) and keeps `MIN_POST_SPACING_MINUTES` (150) from every other post, posted or waiting. With these defaults that's two slots a day, for example 15:00 and 17:30. A thread counts as one post. You can change the gap in the Activity sheet (30 minutes to 6 hours); that overrides the env value. A new gap also re-packs the posts already waiting on **Schedule**: same order, inside the window, rolling into the next days when needed. Times you picked yourself, **Post now**, and posts that are due, retrying, handed off or done keep their time. Bulk approvals each take the next free slot automatically (rolling into the next day when today's window is full).

### Web Push

Optional. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (a `mailto:` or `https:` contact). In the Activity sheet, turn on **Push notifications**. On iPhone, add the app to the Home Screen first (Share → Add to Home Screen), then open it from there and enable push. When your agent publishes new drafts (`POST /api/agent/items` with `added > 0`), you get a notification. Missing VAPID keys only skip push; publishing still works.

### Agent API and MCP

Agents can read and edit the feed without the phone form:

- REST (`Authorization: Bearer $AGENT_TOKEN`): `GET/PATCH/DELETE /api/agent/items…`, `GET /api/agent/queue`, `GET /api/agent/rejections?status=open|settled|all`, `POST /api/agent/rejections/settle` (`{ ids, note? }` — ids may be rejection ids or item ids)
- CLI: `node scripts/feed.mjs rejections [--status open|settled|all]`, `node scripts/feed.mjs settle <id>... [--note "..."]`
- MCP over HTTP: `POST /api/mcp` (JSON-RPC: `tools/list`, `tools/call` for `list_items`, `get_item`, `update_item`, `delete_item`, `list_queue`, `get_x_status`, `list_rejections`, `settle_rejections`)

When an auto-scheduled post comes due, the publisher checks again: if something went out less than the gap ago (a "Now" post, say), or the slot passed more than an hour ago outside the window, the post moves to the next free slot instead of going out. Times you pick yourself and "Now" are not moved. Posts you make outside the app aren't seen.

### X API setup

X turned off OAuth 1.0a for apps created on or after 1 December 2026, so the app uses **OAuth 2.0 User Context**: Authorization Code Flow with PKCE, as a confidential client.

1. In the [X developer portal](https://developer.x.com/en/portal/dashboard), open the app (here `cmo-post-automation`) > **User authentication settings**.
2. **App permissions**: **Read and write**. **Type of App**: **Web App, Automated App or Bot** (confidential client).
3. **Callback URI / Redirect URL**: `https://<your-app>.vercel.app/api/x/callback`, exactly. If you connect from another domain (a custom domain, localhost), add that callback too, or set `X_REDIRECT_URI` to the one registered. **Website URL**: your app URL.
4. **Keys and tokens > OAuth 2.0 Client ID and Client Secret**: put them in Vercel as `X_CLIENT_ID` and `X_CLIENT_SECRET`.
5. Deploy, open the app, tap **Connect X** and approve. The app asks for `tweet.read tweet.write users.read media offline.access`, checks the account is `X_HANDLE`, and stores the tokens in Convex (`kv` row `x_oauth`, AES-GCM encrypted on the Next.js server with a key derived from `SESSION_SECRET`; Convex only sees the sealed values). The `media` scope is required for image and video uploads (`POST /2/media/upload/*`); without it the UI shows **Reconnect X**.

Access tokens last about 2 hours. The publisher refreshes them with the refresh token (`offline.access`) 5 minutes before they expire, inside a transaction holding the row lock, so overlapping cron runs refresh once and share the result (X refresh tokens are single use). If X answers 401 the client refreshes and retries once. If the refresh token is revoked, the app marks the account "needs reconnecting", shows **Reconnect X** in the top bar, and scheduled posts wait (nothing is lost, no attempts are used up) until you reconnect. Disconnect in Activity revokes the tokens at X.

On iPhone, if the home-screen app finishes the X sign-in in Safari, that's fine: the callback is matched by its one-time `state` (kept server-side for 10 minutes), not by your session cookie.

Your X API plan must allow posting and media upload. The client ([src/server/integrations/x/client.ts](src/server/integrations/x/client.ts)) uses only v2 endpoints with `Authorization: Bearer <user access token>`:

| What                               | Endpoint                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Authorize                          | `https://x.com/i/oauth2/authorize` (PKCE S256)                                                                               |
| Tokens                             | `POST /2/oauth2/token` (code exchange and refresh, HTTP Basic client auth), `POST /2/oauth2/revoke`                          |
| Who connected                      | `GET /2/users/me`                                                                                                            |
| Post, reply                        | `POST /2/tweets` with `text`, `media.media_ids`, `reply.in_reply_to_tweet_id` (quote posts hand off to the owner; see above) |
| Media upload (images, GIFs, video) | `POST /2/media/upload/initialize`, `POST /2/media/upload/{id}/append` (4 MB chunks), `POST /2/media/upload/{id}/finalize`    |
| Video processing                   | `GET /2/media/upload?command=STATUS&media_id=...`, polled until `succeeded`                                                  |

### Never posting twice

- A request is claimed with one conditional `UPDATE` and a lock token, so overlapping cron runs can't both take it.
- Right before each API call, one transaction re-checks the request (Undo takes the same row lock) and writes a ledger row, `x_posts(request_id, part_index)`, which is unique. After that, Undo is refused and no run can send that part again.
- If the call may have reached X (timeout, network error, 5xx), the outcome is "unknown" and it is **never retried automatically**. The request fails with "Check X before retrying"; Retry in Activity, after you've checked, sends it again.
- The same caption from another request within 14 days is not posted again.
- Errors before anything was sent (upload trouble, rate limits) retry with backoff: 2, 5, 15, 30, 60 and 120 minutes. X refusing the post (4xx) fails it with X's message.
- Threads post part by part, each replying to the one before. Progress is saved after every part, so a retry or a run that ran out of time continues at the next part.

## Making a draft

```
node scripts/feed.mjs new my-idea --batch first-batch   # makes pieces/001-my-idea/
# put your file in output/, fill in meta.json
node scripts/feed.mjs publish 001                       # or: node scripts/publish-draft.mjs pieces/001-my-idea
```

`meta.json`:

```json
{
  "title": "Short label for you",
  "caption": "The caption. Editable in the app. May be empty.",
  "alts": ["Caption options, shown as chips you tap to fill or add to the caption"],
  "numbers": "Concept notes, shown under the caption box and in details",
  "source": "Optional source",
  "kind": "still",
  "aspect": 1,
  "media": "output/card.png",
  "quote": {
    "url": "https://x.com/someone/status/123",
    "handle": "someone",
    "name": "Some One",
    "text": "The quoted post's text"
  }
}
```

`kind` is `still`, `video` or `text` (no media). `aspect` is width divided by height. A draft can arrive with an empty caption and only notes and options: you write the words on the phone. Notes and `source` link `http(s)` URLs and Markdown links; on X only an exact post URL (`x.com/<handle>/status/<id>`) becomes a link, while `@handles` and profile URLs stay plain text. `quote` is optional and makes the draft a quote post; `"quote": null` removes it. Media goes straight from your machine to Vercel Blob (multipart for big videos); unchanged files aren't uploaded again. Video thumbnails need `ffmpeg`.

## Drafting a thread

A thread is its own card, built from drafts that are already in the app. The drafts stay their own cards too.

```
node scripts/feed.mjs thread put launch-thread thread.json
node scripts/feed.mjs thread get launch-thread     # prints it back, with any edits made in the app
```

```json
{
  "title": "Short label",
  "parts": [
    { "num": 1, "text": "First post, with draft 001's media" },
    { "text": "A text-only post" },
    { "num": 2, "text": "Last post" }
  ]
}
```

## Edit and batch requests

When you tap the pencil or +, the app records a request. If `PIPELINE_WEBHOOK_URL` is set it is POSTed there right away (see [docs/t3-code.md](docs/t3-code.md) for a T3 Code webhook task); otherwise your agent polls:

```
node scripts/feed.mjs pending           # what's waiting
node scripts/feed.mjs take <id>         # claim it
node scripts/feed.mjs refs <id>         # download its reference images to refs/<id>/
node scripts/feed.mjs ack <id> done "reworked as a trade-off matrix"
```

A re-published version of the same draft (a new version, changed content, or the same files after you took the request) also closes its edit request, and so does `ack <id> done`: either way the card comes straight back to the top of the feed tagged Updated.

## Rejection reasons

When you skip, the app asks (without blocking) why. Reasons stay `open` until your agent reads and settles them:

```
node scripts/feed.mjs rejections                 # open reasons with the card's caption, notes and quote
node scripts/feed.mjs rejections --status all
node scripts/feed.mjs settle <id>... --note "prefer concrete hooks"   # id = rejection id or item id
```

Same over HTTP (`GET /api/agent/rejections?status=open|settled|all`, `POST /api/agent/rejections/settle {ids, note}`) and MCP (`list_rejections`, `settle_rejections`). Skipped shows each reason with its **open** or **settled** badge.

## Agent webhooks

Set `AGENT_WEBHOOK_SECRET` on Convex (and `AGENT_WEBHOOK_URL` if your agent is not the default CMO automation) and your agent is told the moment you act: `regeneration_requested`, `piece_rejected`, `piece_approved`, `piece_posted`, `quote_ready`, `decision_undone`. Each is a JSON POST signed Stripe-style: `X-Swipe-Feed-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`, with `X-Swipe-Feed-Event` and `X-Swipe-Feed-Delivery` headers. Failed deliveries retry with backoff for about 2 h 45 min and stay visible at `GET /api/agent/webhooks`. Payloads, verification and retry rules: [docs/how-it-works.md](docs/how-it-works.md#agent-webhooks).

## Convex environment

Set these on the Convex deployment (dashboard > Settings > Environment Variables, or `npx convex env set NAME value`; add `--prod` for production):

| Name                   | Value                                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONVEX_SERVER_SECRET` | The same value as in Vercel: 32+ random characters (`openssl rand -hex 32`). Every function the server calls checks it; the phone's view and owner tokens are signed with it.                                                         |
| `APP_URL`              | Public origin of the app (no trailing slash), e.g. `https://your-app.vercel.app`. Used by the Convex publish cron to call `/api/cron/publish`. Optional if the phone has approved once (origin is stored) or `SWIPE_FEED_URL` is set. |
| `AGENT_WEBHOOK_URL`    | Where your agent receives events. Defaults to the CMO agent's automation, `https://api2.cursor.sh/automations/webhook/1f9929fd-04dc-59cc-917a-3786b139cbe4`; set it to send elsewhere.                                                |
| `AGENT_WEBHOOK_SECRET` | The shared secret your agent uses to check `X-Swipe-Feed-Signature`. Unset: nothing is sent (deliveries are recorded as `skipped`), because webhooks are never sent unsigned.                                                         |

Vercel needs `CONVEX_DEPLOY_KEY` (build), and gets `NEXT_PUBLIC_CONVEX_URL` from the build; set `CONVEX_SERVER_SECRET` there too.

## Migrating from Neon

The data now lives in Convex. To bring over an existing Neon database (drafts, decisions, requests, threads, the posted ledger that stops duplicate posts, Web Push subscriptions, rejection reasons, and the connected X account):

```
DATABASE_URL=postgres://...neon... CONVEX_URL=https://<deployment>.convex.cloud CONVEX_SERVER_SECRET=... npm run migrate:neon -- --dry-run
DATABASE_URL=postgres://...neon... CONVEX_URL=https://<deployment>.convex.cloud CONVEX_SERVER_SECRET=... npm run migrate:neon
```

It is safe to run again (rows are matched by their own ids). Keep the same `SESSION_SECRET` in Vercel and you stay connected to X. Media stays in the same Blob store.

## Local development

```
cp .env.example .env.local     # fill in the secrets; keep X_DRY_RUN=true
npm install
npx convex dev                 # first run: log in or pick a local deployment; writes CONVEX_DEPLOYMENT and NEXT_PUBLIC_CONVEX_URL to .env.local
npx convex env set CONVEX_SERVER_SECRET <the value in .env.local>
npm run dev                    # in a second terminal
```

`npx convex dev` keeps pushing [convex/](convex) as you edit and regenerates `convex/_generated/`; commit it.

## Tests

```
npm run typecheck   # the app, scripts/ (scripts/tsconfig.json) and the service worker (public/tsconfig.json)
npm test            # Vitest + @effect/vitest on an in-memory Convex (convex-test); X is a fake HTTP server
npm run lint        # the managed oxlint policy (.devpunks/settings.json)
npm run build
```

The tests cover the hot-hours scheduler (including DST), the OAuth 2.0 flow (PKCE against RFC 7636's example, code exchange, rotating refresh, concurrent refresh, revoked tokens), the X client (chunked upload, STATUS polling, error classes), the publisher's duplicate guards (overlapping runs, undo races, unknown outcomes, threads resuming), the feed semantics, regenerated cards returning to the queue, rejection reasons, the queue re-packing when the gap changes, signed webhook delivery and retries, the Convex auth boundaries (server secret, view token, owner token), the phone's owner mutations, Web Push, the agent API and CLI, and the Neon import. [tests/support/app.ts](tests/support/app.ts) wires the app's services to the in-memory Convex with a fixed configuration.

[tests/e2e/ui.ts](tests/e2e/ui.ts) drives the running app in a headless browser on phone and desktop sizes, including the live regeneration states. It seeds its own drafts through the agent API and posts nothing. Start the app in dry-run mode against a local Convex deployment, then run it with Node (`playwright-core` is a dev dependency; `CHROMIUM` points at a Chromium or headless-shell binary, `SHOTS=<dir>` saves a screenshot at each step):

```
X_DRY_RUN=true POST_NOW_HOLD_SECONDS=2 npm run dev
BASE_URL=http://localhost:3000 OWNER_PASSCODE=... AGENT_TOKEN=... CHROMIUM=/path/to/chrome-headless-shell node tests/e2e/ui.ts
```

[tests/e2e/sheets.ts](tests/e2e/sheets.ts) takes the same variables and measures every phone sheet at iPhone sizes in WebKit and Chromium, with the keyboard closed and open: the sheet fills the visible area and its field and main button are whole and tappable. It needs Playwright's WebKit once (`npx playwright-core install webkit`).

## Analytics

[analytics/](analytics) shows what your breakouts do that their most similar flops don't. It runs on demo data right after cloning (`cd analytics && pip install -r requirements.txt && python3 server.py`). To mark which posts came from the feed, export the posted ledger and point `feed_ledger` in `analytics/config.json` at it:

```
node scripts/feed.mjs ledger ~/swipe-feed-ledger.json
```

## Android app

[android/](android) is a small app that opens your feed full screen, with a long-press shortcut to the analytics. It has no URLs or keys built in: you give them at build time.

```
FEED_URL=https://your-app.vercel.app/ ANALYTICS_URL=http://192.168.1.20:7468/ android/scripts/build.sh
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

It needs JDK 17 and the Android SDK (`ANDROID_HOME`). `FEED_URL` falls back to the one in `.env`.

## Docs

- [How it works](docs/how-it-works.md): data flow, statuses, API
- [T3 Code connection](docs/t3-code.md): a webhook task for edit and batch requests
- [Stefan's X playbook](skills/stefan-x-playbook/SKILL.md): what to draft and how to post
