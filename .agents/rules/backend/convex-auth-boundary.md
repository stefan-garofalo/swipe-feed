# backend.convex-auth-boundary

- **Authority:** code evidence in `convex/lib/server.ts`, `convex/lib/auth.ts`, `convex/live.ts`, `src/lib/route.ts`.
- **Requirement:** every public Convex function the Next.js server calls is built with `serverQuery` / `serverMutation` (they check `CONVEX_SERVER_SECRET` first), and the routes in front of them keep their owner-cookie (`ownerRoute`, same-origin for writes) or agent-bearer (`agentRoute`) check. Browser code reads only the `convex/live.ts` queries, which call `assertViewer` on the short-lived view token from `/api/live/token`; it never calls a Convex mutation.
- **Activation:** adding or changing a file under `convex/` (other than `_generated/`), `src/lib/backend.ts`, or any `app/api/**` route.
- **Verification:** `tests/regeneration.test.ts` "Convex auth boundaries" passes; a new public function appears in `convex/_generated/api.d.ts` only with a `secret` or `token` argument.
- **Exceptions:** `internalQuery` / `internalMutation` / `internalAction` (webhooks, crons) take no secret because they are not callable from outside.
