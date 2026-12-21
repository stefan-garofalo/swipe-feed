# backend.agent-event-outbox

- **Authority:** code evidence in `convex/lib/events.ts` and `convex/webhooks.ts`; the event contract in `README.md` ("Agent webhooks") and `docs/how-it-works.md` ("Agent webhooks").
- **Requirement:** an owner interaction the agent must hear about calls `emit()` inside the same mutation that records the interaction (it needs the mutation's `Writer`), so the `webhookDeliveries` row commits atomically with it and the signed delivery (retries, backoff, stored status) runs from there. This holds for the server's mutations and the phone's `convex/owner.ts` mutations alike. Payload fields stay `event, timestamp, pieceId, slug, num, title, appUrl` plus the optional `requestId, note, reason, status, runAt, url` (left out when empty).
- **Activation:** adding an owner action, or changing `regeneration_requested`, `piece_rejected`, `piece_approved`, `piece_posted` or `decision_undone`.
- **Verification:** `tests/webhooks.test.ts`, `tests/webhooks-unsigned.test.ts` and `tests/webhooks-default-url.test.ts` pass, including the signature check.
- **Exceptions:** the older `PIPELINE_WEBHOOK_URL` relay (`src/server/features/relay/operations.ts`, started after the response by the routes or `/api/follow-up`, retried by the cron) keeps its own unsigned body for T3 Code tasks.
