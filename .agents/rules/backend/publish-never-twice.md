# backend.publish-never-twice

- **Authority:** code evidence in `src/server/features/publish/run.ts`, `single.ts`, `thread.ts`, `publisher.ts` and `convex/publisher.ts`; `README.md` "Never posting twice".
- **Requirement:** every X API call is preceded by `api.publisher.commit` (`run.ts`), which re-checks the lock token and inserts the unique `xPosts(requestId, partIndex)` ledger row in one mutation; an outcome that may have reached X is recorded as `unknown` and is never retried automatically; thread parts post strictly in order.
- **Activation:** any change to claiming, committing, sending, retrying, requeueing or sweeping posts and threads, including the `/api/follow-up` publish after an undo hold.
- **Verification:** `tests/publisher.test.ts` passes (overlapping runs, undo races, unknown outcomes, resumed threads).
- **Exceptions:** none.
