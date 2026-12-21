# backend.agent-event-outbox

- **Authority:** code evidence in `convex/lib/events.ts` and `convex/webhooks.ts`; the event contract in `README.md` ("Agent webhooks").
- **Requirement:** an owner interaction the agent must hear about calls `emit()` inside the same mutation that records the interaction, so the `webhookDeliveries` row commits atomically with it and the signed delivery (retries, backoff, stored status) runs from there. Payload fields stay `event, timestamp, pieceId, slug, num, title` plus the optional `requestId, note, reason, status, runAt, url, appUrl`.
- **Activation:** adding an owner action, or changing `regeneration_requested`, `piece_rejected`, `piece_approved`, `piece_posted` or `decision_undone`.
- **Verification:** `tests/webhooks.test.ts` passes, including the signature check.
- **Exceptions:** the older `PIPELINE_WEBHOOK_URL` relay (`src/lib/webhook.ts`) keeps its own unsigned body for T3 Code tasks.
