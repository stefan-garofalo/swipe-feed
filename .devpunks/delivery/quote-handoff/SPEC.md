# SPEC — Quote post owner hand-off

```yaml
readiness: agent-ready
capability: quote-post-handoff
Architecture Source: .devpunks/delivery/quote-handoff/ARCHITECTURE.md
task_identity_mode: planning-only
```

## Outcomes

| ID | Outcome |
| --- | --- |
| OUT-001 | Approved single posts with a quote never hit the X API. |
| OUT-002 | At schedule/`now`, owner gets a web push; tap opens hand-off in the PWA. |
| OUT-003 | Hand-off view: image, caption, quoted post, primary open-in-X (share or intent), mark posted, drop quote+send, cancel. |
| OUT-004 | Waiting state is visible and not auto-retried; not shown as failed. |
| OUT-005 | Non-quote singles and all threads keep automatic publish. |
| OUT-006 | Queued quote posts (#18) use the new path; failed quote (#29) can hand off. |
| OUT-007 | Agent items/queue expose `awaiting_owner`; webhooks additive. |

## Acceptance

| ID | Criterion |
| --- | --- |
| AC-001 | `postSingle` with `quoteUrl` → `awaiting_owner`; zero `createTweet` calls. |
| AC-002 | Push payload `url` is `/?handoff=<requestId>`; SW opens that path+query. |
| AC-003 | Mark posted with optional validated X status URL → `posted`; no API send. |
| AC-004 | Drop quote clears `quoteUrl`, requeues, publisher sends without quote. |
| AC-005 | Cancel/undo from `awaiting_owner` returns draft; no later API send. |
| AC-006 | Cron/due never picks `awaiting_owner`. |
| AC-007 | Failed post with quote: owner `handoff` → `awaiting_owner`. |
| AC-008 | Post sheet counts quote as 23 URL chars + space toward `captionMax`. |
| AC-009 | Thread publish unchanged; no quote on parts. |
| AC-010 | Tests + typecheck + lint + build green; mobile screenshots of hand-off view. |

## Constraints

- Public web + X intent/share only.
- No production data mutation; no real owner pushes in tests.
- Backward-compatible agent contract.
- Match dark UI conventions.

## Non-goals

- Attaching media via X intent (impossible).
- Changing X API plan or using undocumented endpoints.
- Quote support on thread parts.
