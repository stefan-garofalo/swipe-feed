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
2. **Spacing** (29 Dec): space standalones 1 hour apart. Never flag a 1-hour gap as a spacing problem.
3. **Timely quote posts first** (since 23 Dec 2026): target 2 quote posts a day on early-accelerating niche posts, alongside standalones. Replies stay selective, for high-value threads.
4. **Quote hand-off**: the X API refuses quotes of other people's posts, so quote cards are never auto-posted. Send Stefan the prefilled X draft link (text-only, no graph) and he posts it by hand with zero friction. If a quote card ever auto-posts or shows failed, fix the card state.
5. **Links go in a reply**, never in the post body.
6. **Follow up on traffic** (28 Dec): when a post or reply passes ~100 views or gets a reply from a real person, flag it in reviews so Stefan can follow up within a few hours. Filter out AI slop and bot replies first; never flag or pitch them as follow-ups or story continuations.

## Making a batch

Using cloud agents is always pre-approved (26 Dec), including launching them and sending follow-ups to Gemini 4 Neon, in scheduled routines and in chat. Generating, revising, rendering and publishing swipe-feed drafts is always pre-approved too. Run all of this autonomously without asking Stefan for approval. Stefan decides what needs review and what does not; he reviews the drafts themselves before anything is posted to X. Existing routing rules still apply (swipe-feed app coding goes to T3 Code).

1. Read the ledger, open rejections, and the sources listed in `proposal-prompt.md` section 2.
2. Send `proposal-prompt.md` verbatim to Gemini 4 Neon with the material appended, including `skills/image-prompt.md` verbatim and `/workspace/cmo/story-map.md`. For code-sourced topics, send pointers only (see the delegation rule).
3. Neon returns exactly 8 proposals with `card_tsx` for standalones. Render, check against `proposal-prompt.md`, then publish each draft:
   `node scripts/feed.mjs new <slug> --batch <name>`, fill in `meta.json`, `node scripts/feed.mjs publish <piece>`.
4. A batch is done when all 8 drafts are in the app.

## Feedback intake flow

Run this on **every** piece of Stefan's feedback: a chat message, a swipe-feed rejection, a regeneration note, or praise. CMO owns intake, whether the feedback arrives in chat or through the swipe-feed realtime-events routine. Finish it before replying with anything beyond a short acknowledgement. Adding his quote next to a rule is not intake. Intake is done only when the rule itself says the new direction.

**1. Save first, always.** Before anything else, write the item as its own file in `/workspace/cmo/feedback-inbox/`, named `<id>.md`, holding the id, Madrid time, card, and Stefan's words exactly. Ids, one per event:
- `rej:<rejection id>`
- `chat:<message id>`, or `chat:<YYYY-MM-DDTHH:MM:SS>-<n>` when no message id is available (`n` = 1, 2, … for several messages in the same second)
- `note:<card>:<event id>`, or `note:<card>:<YYYY-MM-DDTHH:MM:SS>-<n>` for repeated regenerations of one card

Never overwrite an existing inbox file. If the same event is saved again (a retry), reuse the id it already has; pick a new `n` only for a different event. Swipe-feed rejections are also durable in the app while open (`node scripts/feed.mjs rejections`), so a missed one is picked up from there.

**2. Take the lock, or leave it to the owner.** `git pull --ff-only`, then `mkdir /workspace/cmo/.feedback-intake.lock` and write your own run token into `owner` inside it.
- If it exists and is under 15 minutes old, another intake owns it: stop here. Your item is saved in the inbox, and the owner or the next run processes it. Never touch that lock.
- If it is older than 15 minutes, the owner died: remove it and take it again.
- Release only your own lock: remove it only if `owner` still holds your token.

**3. Process every pending item** while you hold the lock: every file in the inbox, every log row still `pending`, and every open swipe-feed rejection not yet logged. Copy each new item into `skills/feedback-log.md` with `landed in` = `pending`. An item is done only when its log row's `landed in` names where it landed; a row that is only logged is resumed, never skipped.

For each pending item:
1. **Direction.** One sentence on what must change in future proposals or in how CMO works, as strong as he said it.
2. **Classify.** `action`: a one-off instruction or bug report with no lesson; do it, no rule change. `one-off`: about this card or angle only ("not interested"); add the angle to gate 15 and keep any standing lesson in the reason. `standing`: a direction for future proposals. `praise`: update the benchmark in the matching section, only if it changes what "good" means.
3. **Route.** Generation, voice, topic, quote, visual, story or revision rules go to `proposal-prompt.md`. Workflow, posting, delegation, approvals or intake go to this file. Stories go to `/workspace/cmo/story-map.md`. The profile keeps high-level invariants only. Memory keeps a one-line dated changelog entry only, never rules.
4. **Rewrite the rule** in place so it states the new direction, or add one new rule in the format below. Never append his quote, the card number and a timestamp to an unchanged rule. If he repeats a complaint because a generated post broke an existing rule, that rule is too weak or was not applied: make it more concrete and checkable, so the next generation can check each proposal against it. Record `no change` only when the existing rule already fully expresses it and the feedback does not show a generation failure.
5. **Latest steer wins.** Read the whole rulebook, not only the target section. Rewrite or delete an older conflicting rule in place. Never add a dated patch section, and never soften his constraint. If it is unclear which steer is newer or what he meant, ask him once, briefly.
6. **Dedupe.** One rule per direction, in one place. Merge duplicates into the owning rule.

**4. Verify, commit, push.** Run `git diff` and `node scripts/check-rulebook.mjs`. For each standing item, point to the sentence in the rule that now states its direction; if the only change is an added quote, citation or date, go back to step 4 of the item. The check must pass. Set each finished row's `landed in` to the rule that carries it (or `action` / `no change` with the reason). Commit the batch, message naming the cards and the direction (for example `skills: #61/#64 broad high-signal takes gate`), and push to `origin/main`. If the push fails, report the unpushed commit and do not settle anything.

**5. Settle, clean up, confirm.** Only after the push, settle the processed swipe-feed rejections (`node scripts/feed.mjs settle <id>... --note "<rule changed>"`) and delete their inbox files, and the inbox files of finished chat and note items. Then send one short message to Stefan naming the rule that changed and what it now says; if nothing changed, say nothing beyond a short acknowledgement. Never settle or confirm an item whose direction is not in a rule.

**6. Before releasing,** check the inbox, the log and open rejections again for anything that arrived meanwhile, and process it from step 3. Then release your own lock.

**Rule format.** One bullet or numbered item per rule:
`- **Short name** (DD Mon): imperative instruction for future proposals.`
The date is when Stefan last set or changed the rule. No quotes of his feedback, no rejection reasons, no timestamps. Card numbers only in gate 15 and on benchmarks. Calibration examples in section 4 are post texts, not feedback.

**Code and specs.** Intake never means digging through code. When feedback asks for depth on a code-sourced card, pass the pointers to Gemini 4 Neon (see the delegation rule).

## Story routines (confirmed 25 Dec 2026)

Story threads and the north-star anchor live in `/workspace/cmo/story-map.md`; the generation rules are in `proposal-prompt.md` section 7.

- **Story reaction check, every 2 days around 18:00 Europe/Madrid** (28 Dec): review Stefan's recent posts and their replies, bookmarks and quotes, filter out AI slop and bot replies, update the thread entries in `/workspace/cmo/story-map.md`, and message Stefan only when there is a concrete story continuation or callback worth pitching. Silent otherwise.
- **Sunday 22:45 weekly review**: include 3–4 short optional interview questions (what happened, what went wrong, what you noticed, what you believe now) and save his answers to the story map's weekly interview log.
- **New threads**: propose one only when it grows from @Learning, Stefan's north star, his active study tracks or his interview answers, and only after Stefan agrees. Record dropped candidates in the story map.
