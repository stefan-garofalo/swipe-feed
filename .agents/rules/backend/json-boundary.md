# backend.json-boundary

- **Authority:** code evidence in `convex/lib/json.ts`, `src/server/platform/http/request.ts` and each domain's `schemas.ts`; the managed lint policy (`anti-slop/no-runtime-typeof`, `no-unknown-parameters`, `no-unsafe-dictionary-type`).
- **Requirement:** untyped JSON is decoded with an Effect `Schema` where it enters, before any code branches on it: request bodies through `readJsonBody` / `decodeBody` with the feature's `schemas.ts` (`src/server/platform/http/request.ts`); Convex `v.any()` arguments, stored kv values and request or webhook payloads through `convex/lib/json.ts` (`decodeLoose`, `LooseStruct`, `Text`, `jsonOf` and the `*Of` readers, which keep the old tolerant reading: a missing or mistyped field becomes its default); third-party and agent-API replies through their `schemas.ts` (`src/server/integrations/x/schemas.ts`, `scripts/lib/schemas.mjs`); the phone's replies through the entity model schemas.
- **Activation:** reading a request body, a query string, an agent payload, a stored kv value, a request `payload`, a Convex reply in the browser, or a third-party JSON response.
- **Verification:** `npm run lint` reports no anti-slop findings; `npm run typecheck` passes.
- **Exceptions:** none.
