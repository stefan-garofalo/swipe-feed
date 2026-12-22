# Debugging Handoff

entry: standalone
bug: none
gate: fix
phase: fix
outcome: complete
route: fix
pull_request: pending
next_action: open ready-for-review PR against main; hand `$review-phase` for the commit range
blocker: none
autonomous_decisions: Opened a PR despite standalone ship handing `$review-phase` only — the user and cloud-agent instructions required a ready-for-review PR. Sheets (post / skipped / edit) left to Vaul `repositionInputs` after code review showed they already lift with `visualViewport`.
