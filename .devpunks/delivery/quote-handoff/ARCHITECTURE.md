# Architecture — Quote post owner hand-off

```yaml
status: compiled
readiness: agent-ready
capability: quote-post-handoff
source: user delivery brief 2026-04 X API quote restriction
```

## Situation

Self-serve X API plans refuse quote posts (403). Swipe-feed currently sends `quote_tweet_id` from `postSingle`. The owner still wants quote posts and will press Post in the X app.

## Solution shape

| Layer | Change |
| --- | --- |
| Publisher | If a single-post payload has `quoteUrl`, never call X. After claim, move request+decision to `awaiting_owner`, emit `quote_ready`, return outcome `awaiting_owner`, send web push with deep link. |
| Owner | Actions on `awaiting_owner`: mark posted (optional validated X link), drop quote + requeue auto-publish, cancel/undo. Failed quote posts: `handoff` → `awaiting_owner`. |
| Phone | Deep link `/?handoff=<requestId>` opens hand-off sheet. Primary: Web Share (image+text) or X intent fallback. Quote counts toward 280 in post sheet. |
| Agent | Items/queue expose `awaiting_owner`. Additive webhook `quote_ready`. |
| Threads | No change: parts never quote. |

## Invariants

1. No X createTweet for any request while `quoteUrl` is set.
2. `awaiting_owner` is never in publisher `dueIds` / auto-retry.
3. Drop-quote is the only path that removes `quoteUrl` and requeues for API publish.
4. Status strings remain free-form; new value is additive.

## Surfaces

- `convex/` — publisher hand-off mutation, owner actions, events, agent list/queue, schema comments
- `src/server/features/publish/` — divert in `single.ts`; outcome type; push notify
- `src/server/features/push/` — `notifyQuoteReady`
- `src/features/` + `src/entities/` — hand-off UI, activity labels, char count, deep link
- `public/sw.js` — preserve query on notification open
- `tests/` — hand-off, no-double-post, queued divert, auto path
- `docs/`, `README.md`
