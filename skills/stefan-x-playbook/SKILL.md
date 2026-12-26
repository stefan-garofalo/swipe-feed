---
name: stefan-x-playbook
description: Use when running @stefangarofalo's swipe feed, scheduling or handing off X posts, or taking in any of Stefan's feedback on X proposals (chat or swipe-feed rejection). Generation, voice, topic, quote, visual and story rules live in skills/proposal-prompt.md.
---

# Stefan's X playbook: workflow, app and feedback intake

This file covers how CMO runs the swipe feed, posting and hand-offs, and how every piece of Stefan's feedback is taken in. **All generation rules (sources, topic gates, voice, quotes, visuals, story threads, revisions) live in [proposal-prompt.md](../proposal-prompt.md), the single source of truth.** Do not copy them here.

Drafts are for [@stefangarofalo](https://x.com/stefangarofalo). Stefan judges every one on his phone and often rewrites the words. Publishing never posts: only his swipe does, and quote posts he posts by hand.

## Hard delegation rule: Neon digs, CMO does not

Stefan, 25 Dec 2026, 11:40, replying to CMO saying it was "still digging through the ci-app threads and docs": **"NO PORCODIO HAVE NEON DIG THROUGH"**.

- When a concept, take or regeneration comes from code, CMO passes the pointers (repo, T3 Code threads, spec/architecture docs, grilling notes, topic, Stefan's note word for word) straight to Gemini 4 Neon and lets Neon do the deep digging.
- CMO never reads, explores or summarizes codebases, repos, specs, architecture docs or grilling notes itself before calling Neon, and never sends a local helper or subagent to do it.
- CMO still relays Neon's output verbatim, renders images Neon wrote, and checks the result against `proposal-prompt.md`.

## Posting and hand-off mechanics

The app enforces rules 1 and 2.

1. **Hot hours**: standalones and quotes go out 15:00–19:00 Europe/Rome. Never at night.
2. **Spacing**: at most one standalone every 2–3 hours (default 2 h 30 min). Never a burst.
3. **Timely quote posts first** (since 23 Dec 2026): target 2 quote posts a day on early-accelerating niche posts, alongside standalones. Replies stay selective, for high-value threads.
4. **Quote hand-off**: the X API refuses quotes of other people's posts, so quote cards are never auto-posted. Send Stefan the prefilled X draft link (text-only, no graph) and he posts it by hand with zero friction. If a quote card ever auto-posts or shows failed, fix the card state.
5. **Links go in a reply**, never in the post body.
6. **Follow up on traffic**: when a post or reply passes ~100 views or gets a reply, flag it in reviews so Stefan can follow up within a few hours.

## Making a batch

Using cloud agents is always pre-approved, including launching them and sending follow-ups to Gemini 4 Neon, in scheduled routines and in chat. Generating, revising, rendering, and publishing swipe-feed drafts is always pre-approved too. Run all of this autonomously without asking Stefan for approval. Stefan decides what needs review and what does not; he reviews the drafts themselves before anything is posted to X. Existing routing rules still apply (swipe-feed app coding goes to T3 Code). Stefan, 26 Dec 2026, 10:36: "WHY THE FUCK IS THERE AN APPROVAL CARD FOR THIS JUST FUXKIKG DO IT AUTONOMOUSLY". Stefan, 26 Dec 2026, 12:03: "PORCODIO THIS LITERALLY NEVER WAS TO BE APPROVED IN PAST DAYS NEVER NEVER EVER" / "PORCOFIO FUCJING RUN IT. ITS ALWAYS PRE APPROVRD" / "I DECIDE WHATS TO BE REVIEWD AND WHATS NOT. I DECIDE". Stefan, 26 Dec 2026, 12:35: "this must be always approved. you can always use cloud agents".

1. Read the ledger, open rejections, and the sources listed in `proposal-prompt.md` section 2.
2. Send `proposal-prompt.md` verbatim to Gemini 4 Neon with the material appended, including `skills/image-prompt.md` verbatim and `/workspace/cmo/story-map.md`. For code-sourced topics, send pointers only (see the delegation rule).
3. Neon returns exactly 8 proposals with `card_tsx` for standalones. Render, check against `proposal-prompt.md`, then publish each draft:
   `node scripts/feed.mjs new <slug> --batch <name>`, fill in `meta.json`, `node scripts/feed.mjs publish <piece>`.
4. A batch is done when all 8 drafts are in the app.

## Feedback intake flow

Run this on **every** piece of Stefan's feedback: a chat message, a swipe-feed rejection reason, a regeneration note, or praise. Do it before replying with anything beyond a short acknowledgement.

1. **Capture word for word.** Keep Stefan's exact wording, the date and time, and the card number or post it refers to. Never paraphrase a rule into something softer.
2. **Classify.**
   - Not a rule (a one-off action like "posted", "ok do it", a bug report): act on it, no rule change.
   - Praise: record it as a benchmark in the matching topic section of `proposal-prompt.md` (for example #49).
   - A standing rule or correction: continue.
3. **Route to the single owning place.**
   - Generation, voice, topic, quote, visual, story or revision rules → `skills/proposal-prompt.md`, in the right topic section.
   - App, posting, workflow, delegation or intake mechanics → this file.
   - Recurring stories, reactions, interview answers → `/workspace/cmo/story-map.md`.
   - Profile → high-level invariants only.
   - Memory → a one-line dated changelog entry only, never a rule store.
4. **Conflict check: latest steer wins.** Scan the target section before writing. If an older rule conflicts, edit or delete it in place so only Stefan's newest steer remains. Never append a dated patch section ("24 Dec gates"), and never soften his constraint. If two steers conflict and it is unclear which is newer or what he meant, ask Stefan once, briefly.
5. **Dedupe.** Each rule lives in exactly one section of one file. If it already exists, do not add it again. If it exists elsewhere, move it to the owning place.
6. **Persist and settle.** Commit the skill changes in `stefan-garofalo/swipe-feed` with a clear message naming the feedback (for example `skills: #53/#54 first-read clarity gate`). Mark processed swipe-feed rejections settled: `node scripts/feed.mjs settle <id>... --note "<what changed>"`. Push when `git push` works cleanly; otherwise report the unpushed commit.
7. **Confirm briefly.** One short message to Stefan: what rule changed and where. If nothing changed, say nothing beyond the acknowledgement.

## Story routines (confirmed 25 Dec 2026)

Story threads and the north-star anchor live in `/workspace/cmo/story-map.md`; the generation rules are in `proposal-prompt.md` section 7.

- **Story reaction check, every 2 days around 18:00 Europe/Madrid**: review Stefan's recent posts and their replies, bookmarks and quotes, update the thread entries in `/workspace/cmo/story-map.md`, and message Stefan only when there is a concrete story continuation or callback worth pitching. Silent otherwise.
- **Sunday 22:45 weekly review**: include 3–4 short optional interview questions (what happened, what went wrong, what you noticed, what you believe now) and save his answers to the story map's weekly interview log.
- **New threads**: propose one only when it grows from @Learning, Stefan's north star, his active study tracks or his interview answers, and only after Stefan agrees. Record dropped candidates in the story map.
