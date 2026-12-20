---
name: stefan-x-playbook
description: Use when drafting, reviewing or scheduling X posts for @stefangarofalo, or making a batch of drafts for his swipe feed.
---

# Stefan's X playbook

Drafts for [@stefangarofalo](https://x.com/stefangarofalo). Stefan judges every one on his phone and often rewrites the words, so a draft's job is a strong **visual** and a real **angle**; the caption is a starting point he edits. Publishing never posts: only his swipe does. Background principles are in [what-works-on-x](../what-works-on-x/SKILL.md).

## The niche

Builder-engineer content from someone who ships these systems:

- **Effect**, **Effect Workflow** (durable execution), **Effect Cluster** (sharding, entities, distributed actors)
- **AI agents**: tool loops, orchestration, evals, failure modes in production
- **System design**: queues, retries, idempotency, backpressure, consistency trade-offs
- **Functional programming** in TypeScript: typed errors, dependency injection with layers, schemas
- **Builder tooling**: dev loops, CLIs, editors, deploys

Each draft rests on one opinion Stefan holds and would defend in the replies. A draft that anyone in the niche could have posted is cut.

## Visual formats

Pick the format that carries the idea in one glance:

| Format | Use it for |
|---|---|
| Architecture **before/after** diagram | "we replaced X with Y and this is what moved" |
| Code comparison, side by side | same task in two styles (Promise vs Effect, try/catch vs typed errors) |
| Trade-off matrix or tier list | ranking options; every cell and placement is an opinion |
| Failure trace / timeline | how an incident or retry storm unfolds, minute by minute |
| Excalidraw-style or SVG sketch | the wildcard: a hand-drawn mental model |
| Quote card | one sentence worth screenshotting, from Stefan's own words |

Design rules for every frame:

- **Light background**, dark text, one accent color. High contrast, readable at phone size.
- **Finished state on frame 1**: the full diagram, matrix or comparison is visible in the first frame. A video builds toward it after, never before.
- **Plain title**: a concrete claim or label ("Retries without idempotency keys"), in Stefan's register. Titles that sound like engagement bait ("You won't believe…", "Here's why X is dead") get rewritten as the plain claim.
- **Source footer**: a small line naming where facts come from (docs, a public benchmark, "from my own setup").
- Code in images is short, real and compiles; diagram labels match the names the libraries actually use.

## Posting rules

The app enforces rule 1 and 2; draft with all seven in mind.

1. **Hot hours**: standalone posts go out 15:00–19:00 Europe/Rome. The app's Schedule picks the slot.
2. **Spacing**: 2–3 hours between standalone posts (default 2 h 30 min). A thread counts as one.
3. **Replies first**: before a standalone post, Stefan spends time replying to others in the niche. Drafts that answer a specific post go out as quote posts (`"quote"` in `meta.json`) or replies.
4. **Substance over praise**: a reply or quote adds a fact, a counterexample, a trade-off or a piece of code. Agreement alone isn't a draft.
5. **Links go in a reply**, never in the post body. Put the link in `source` or `numbers` so Stefan can add it as a first reply.
6. **Stakes for standalones**: a standalone post states something that can be wrong, and what it costs if it is (latency, money, an outage, a rewrite).
7. **Follow up**: when a post passes 100 views or gets replies, draft a follow-up (a reply with the deeper detail, or a thread) within the day.

## Truth rules

Hard guardrails. Every number, quote and claim comes from Stefan's notes, public docs or a public source named in the footer; a draft without a source for a figure leaves the figure out. Keep every example generic: no client, colleague or employer names, no company names from his work, no ticket or incident IDs. "A payments service" and "a team I worked with" are the register.

## Making a batch

1. **Read what exists**: recent posts and results if available (`analytics/`, `./xe insights`), and what's already in the feed, so the batch says something new.
2. **Pick angles**: one opinion per draft, drawn from the niche list. Vary the formats across the batch: no two matrices in a row.
3. **Render** the visual to the design rules, then write `meta.json`:
   ```
   node scripts/feed.mjs new <slug> --batch <name>
   # output/card.png (or video.mp4), then meta.json
   node scripts/feed.mjs publish <piece>
   ```
   Put the angle and sources in `numbers` and `source`, and two or three caption options in `alts`. Leave `caption` empty when you're unsure of the words: Stefan taps an option or writes his own. When you do write one, it fits in 280 characters counted the way X counts, has no link, and reads like a person said it.
4. **Publish each draft as soon as it's ready**, so it lands while he's swiping.

A batch is done when every draft is in the app, each `numbers` names the opinion it rests on and every figure's source, and the formats vary.

## Learn from his swipes

His rewrites are the signal. When he changes a caption, compare it to the options you gave and match his version next time; when a format keeps getting skipped, use it less. Write lasting corrections into this file.
