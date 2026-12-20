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

- **Always dark background** (T3 Code dark theme: `#0a0a0a` background, `#f5f5f5` text, `#346bf1` accent). High contrast, readable at phone size.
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

## Sources and visuals (mandatory, set 20 Dec 2026)

**Topics come from both feeds.** Before picking angles, read (1) Stefan's recent daily `brain` notes (what he actually built this week) and (2) his X home timeline and X bookmarks via the `user-x` connector (`get_users_timeline`, `get_users_bookmarks` on his own id). A good topic sits where the two overlap: something he did that the people he reads are arguing about. Skip off-niche feed noise (football, anime, gossip). Never name clients, colleagues, tickets or internal metrics.

**Visuals use `$show-me`** (`skills/show-me/SKILL.md`). Pick the smallest view that carries the insight: pseudocode, call tree, component or file tree, table, Mermaid sequence/flow, or a diff. Render it as the card. Anti-slop rules:
- The visual alone must make the point: a real structure, real code, real data, or a real before/after diff. If removing it loses nothing, cut it.
- No decorative fluff: no icons, gradients, stock shapes, emoji, glowing boxes, "AI brain" art, or abstract arrows between vague nouns.
- Real labels only (actual function, type, service, step names). No invented numbers; every figure has a source in `numbers`.
- One view per card unless two views answer different questions. Text lines ≤ 80 columns; multi-column mappings go in a table.
- The visual adds no claim the caption or source doesn't back.
- Pair it with a one-line textual conclusion, not a slogan.

**Render with T3 Code's visualization prompting** (`skills/t3-visualization/SKILL.md`): show-me picks the view; T3's html_render rules set how it looks. Self-contained HTML, T3 theme variables only (always dark: #0a0a0a bg, #f5f5f5 text, #818181 muted, #346bf1 accent = --chart-1), color only for meaning, no outer card/banner/decorative background, 16px-padded boxes with var(--radius), fixed-height charts, preview and fix every clipped label or overflow before export. The caption gives the conclusion; it never restates the visual.


## Writing guidance (from Adam Holter's "how to do good on X (i think)", encoded 20 Dec 2026)

Full article read. Every rule below applies to every draft; adapted to Stefan's niche and guardrails.

1. **Authenticity is rule #1.** People smell AI-generated or unoriginal content from a mile away, and one inauthentic post ruins a reputation: not even once. Every draft comes from Stefan's real work (brain notes), real opinions and real data. If anyone could have posted it, cut it. Never invent experience, numbers or stories.
2. **Shots on goal (consistency).** Any single post likely goes nowhere (in the article, 80% got under 2k views); breakouts come from volume. Give Stefan many real, varied options per batch, not one polished bet. Volume is also how he learns: feedback arrives within hours.
3. **Learn from feedback.** Valid cues + fast feedback build intuition (Kahneman & Klein). Before each batch, read what landed and what didn't (analytics, his swipes and rewrites) and phrase toward the patterns that worked.
4. **Be concise.** Cut any word you can; swap long words for short ones with the same effect.
5. **Hook in ~5 words.** If the first five or so words (and the first frame) carry nothing interesting, they scroll. Lead with the claim, number or tension, never with setup.
6. **Don't qualify to death.** Write for the people who benefit from the point (those who didn't know), not for experts hunting exceptions. Drop defensive caveats; Stefan handles exceptions in the replies.
7. **Engaging visual on almost every post.** Image or video, built from real data/code (coded graphics are fine; no designer needed). Something to engage with in the first second, ideally the first frame; a video never makes you wait for the point.
8. **Mix familiar and novel.** Too familiar: scrolled past. Nothing to latch on to: too strange. Take one thing the niche recognizes (a Promise retry loop, a CI pipeline, an agent tool loop, an Effect Layer) and apply one striking twist (flip it, rank it, show its failure, compare it to the opposite).
9. **Give an opinion to react to.** Something to agree or disagree with. This is not rage bait: rage bait says what you don't believe; a take is something Stefan believes and will defend.
10. **Rankings and tier lists work** because every placement and every omission is an opinion; people argue each point, and the agreement from respected builders comes because the critics pushed it into their feed. Expect and want disagreement.
11. **Plain, human register.** A casual, honest tone ("dumb question, but…", "i think") beats polished marketing copy. No engagement-bait titles.
12. **Ask openly when unsure.** It's fine to end by inviting corrections or what was missed, when Stefan genuinely wants input.
