# Quote hand-off — implementation notes

## Behaviour

- Single posts with `quoteUrl` divert after claim to `awaiting_owner` (no X API, no media upload, no ledger).
- Push: `/?handoff=<requestId>` → hand-off sheet (Web Share files+text when available; else `x.com/intent/post`).
- Owner: mark posted (optional X URL) | drop quote → requeue auto | cancel.
- Failed quote (403 era): stays `failed` after deploy (no auto hand-off/push). Owner/agent may `mark_posted` with required X status URL, or `handoff`/`retry` → `awaiting_owner`.
- Agent: `PATCH /api/agent/items/<id>` `{ decision: "posted", tweetUrl }` (any `x.com/<owner>/status/<id>`).
- Threads: never send `quote_tweet_id` (AD-2).
- Caption counter: +24 for quote link.

## Validation

- `npm run typecheck` / `lint` / `test` / `build` green.

## UI Evidence Links

| Surface | Viewport | Before | After | Notes |
|---------|----------|--------|-------|-------|
| Quote hand-off sheet | iPhone 14 | N/A (new) | `/opt/cursor/artifacts/handoff-sheet-mobile.png` | Fixture detail; media CDN may be blank in headless |
| Mark-as-posted expanded | iPhone 14 | N/A (new) | `/opt/cursor/artifacts/handoff-sheet-mobile-mark.png` | Optional X link field |

## Taps (happy path)

1. Notification tap → PWA opens hand-off (`/?handoff=…`)
2. **Post in X** (user gesture) → share sheet or intent
3. Complete post in X app
4. Back to Swipe Feed → **Mark as posted…** → **Mark as posted** (optional paste = +1)

Minimum after open: **2 taps** (Post in X → Mark as posted) if share lands caption+image+quote in X and no URL paste.
Intent fallback needs image attach separately (copy/save) → more taps.

## Needs real iPhone

- Whether iOS standalone PWA `navigator.share({ files, text })` offers X and whether X accepts image+text.
- Push deep-link focus/navigate with service worker `path+search`.
