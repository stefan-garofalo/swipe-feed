# PLAN — Quote post owner hand-off

```yaml
task_identity_mode: planning-only
relation_mode: unprojected
sync_skip_reason: AFK delivery AD-quote-handoff-1; planning-only; no Linear projection required for this operational fix.
```

## Tasks

### T1 — Publisher divert + status
- **Write:** `convex/publisher.ts`, `convex/lib/events.ts`, `convex/schema.ts` (comments), `src/server/features/publish/{single,contract,run}.ts`, `src/server/features/push/operations.ts`
- **Do:** `handOffQuote` mutation; divert before media/commit; push; outcome `awaiting_owner`; event `quote_ready`
- **Gate:** unit publisher test quote → awaiting_owner, no X

### T2 — Owner actions + agent surface
- **Write:** `convex/lib/requests.ts`, `convex/owner.ts`, `convex/lib/agent.ts`, related live/activity
- **Do:** actions `handoff`, `mark_posted`, `drop_quote`; queue/items expose status; undo/cancel from awaiting
- **Depends:** T1

### T3 — Phone hand-off UI + deep link + char count
- **Write:** `public/sw.js`, feed bootstrap, new hand-off sheet, detail/activity labels, `post-sheet` count
- **Depends:** T2 for action wiring

### T4 — Tests, docs, validation
- **Write:** `tests/*`, `docs/how-it-works.md`, `README.md`
- **Gate:** `npm run typecheck && npm test && npm run lint && npm run build`; mobile screenshots

## Waves

1. T1
2. T2 + T3 (T3 can stub handlers then wire)
3. T4
