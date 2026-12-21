# frontend.live-client-modules

- **Authority:** code evidence in `src/client/app.ts`, `src/client/feed-app.ts`, `src/client/live.ts`.
- **Requirement:** the phone UI is imperative DOM code in `src/client/*.ts` sharing one `app` object; listeners are bound once through `app.listen` (or with `{ signal }`) so `startFeed()` cleanup removes them; live data arrives through `connectLive` and is merged without moving the front card while a swipe, drag or sheet is in progress.
- **Activation:** changing the swipe card, grid, sheets, Activity, details, or the live connection.
- **Verification:** `npm run typecheck`; `tests/e2e/ui.mjs` against a dry-run server (see `README.md` "Tests").
- **Exceptions:** `src/components/feed-app.tsx` renders the static markup once with React and must not re-render it.
