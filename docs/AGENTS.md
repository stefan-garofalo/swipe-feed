## Docs Guidance

## Skills

| Skill                      | Exact trigger                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `docs-onboarding`          | When the task explicitly invokes `docs-onboarding`, read `../.agents/skills/docs-onboarding/SKILL.md`.                   |
| `rule-authoring`           | When the task explicitly invokes `rule-authoring`, read `../.agents/skills/rule-authoring/SKILL.md`.                     |
| `write-graph-based-skills` | When the task explicitly invokes `write-graph-based-skills`, read `../.agents/skills/write-graph-based-skills/SKILL.md`. |
| `writing-beats`            | When the task explicitly invokes `writing-beats`, read `../.agents/skills/writing-beats/SKILL.md`.                       |
| `writing-for-agents`       | When the task explicitly invokes `writing-for-agents`, read `../.agents/skills/writing-for-agents/SKILL.md`.             |
| `writing-fragments`        | When the task explicitly invokes `writing-fragments`, read `../.agents/skills/writing-fragments/SKILL.md`.               |
| `writing-shape`            | When the task explicitly invokes `writing-shape`, read `../.agents/skills/writing-shape/SKILL.md`.                       |

`docs/` holds the human-facing reference for operating the app: `how-it-works.md` (data flow, statuses, the HTTP and webhook contracts), `t3-code.md` (the T3 Code task that answers edit and batch requests) and screenshots under `images/`. Setup and deployment steps live in the root `README.md`; code-level rules live in the [Rule Registry](../.agents/rules/index.md).

- Describe behavior the code has now. Name routes, env vars, CLI commands and payload fields exactly as they appear in `src/app/api/**`, `.env.example`, `scripts/feed.mjs` and `convex/lib/events.ts`.
- Keep one home per fact: setup and env vars in `README.md`, contracts and statuses in `how-it-works.md`; link instead of repeating.
- Write plain, short sentences for a reader setting the app up or wiring an agent to it.

Read the [Source Guide](../opensrc/README.md) when a page explains third-party library behavior.

When a change to routes, payloads, env vars or statuses lands, update the matching page here in the same change and check every link with `grep -o '](\S*)' docs/*.md`.
