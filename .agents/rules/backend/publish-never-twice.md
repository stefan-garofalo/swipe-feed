# backend.publish-never-twice

- **Authority:** code evidence in `src/lib/publish/publisher.ts` and `convex/publisher.ts`; `README.md` "Never posting twice".
- **Requirement:** every X API call is preceded by `api.publisher.commit`, which re-checks the lock token and inserts the unique `xPosts(requestId, partIndex)` ledger row in one mutation; an outcome that may have reached X is recorded as `unknown` and is never retried automatically; thread parts post strictly in order.
- **Activation:** any change to claiming, committing, sending, retrying, requeueing or sweeping posts and threads.
- **Verification:** `tests/publisher.test.ts` passes (overlapping runs, undo races, unknown outcomes, resumed threads).
- **Exceptions:** none.
