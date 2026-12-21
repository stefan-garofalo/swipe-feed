#!/usr/bin/env node
// @ts-check
// feed: the one CLI your content agent needs.
//   feed new <slug> [--batch name]     next number, makes pieces/NNN-slug/ with a blank meta.json
//   feed publish <piece>... | --all    check meta.json, upload, put the draft in the app (posts nothing)
//   feed thread put <id> <file.json>   draft a thread as one card: {title, batch, parts: [{num, text}]}; a part with no num is text only
//   feed thread get <id>               print a drafted thread (with your edits in the app) as that same JSON
//   feed pending                       edit and batch requests from your phone
//   feed take <id>                     claim one (so two agents don't both work on it)
//   feed ack <id> <working|done|failed> ["summary"]
//   feed refs <id>                     download a request's reference images to refs/<id>/
//   feed ledger [file]                 what went out to X, as posted-ledger.json (analytics/lib/from_feed.py reads it)
//   feed rejections [--status open|settled|all]   open rejection reasons (default open) with item context
//   feed settle <id>... [--note "..."] mark rejection reasons settled (id = rejection id or item id)
// Settings come from the environment, then .env in the repo root: FEED_URL (or APP_URL), AGENT_TOKEN (or
// FEED_TOKEN), PIECES_DIR. The commands live in lib/feed.mjs.
import * as Effect from "effect/Effect";
import { AgentApi } from "./lib/agent-api.mjs";
import { feed } from "./lib/feed.mjs";
import { runMain } from "./lib/main.mjs";

const program = feed(process.argv.slice(2)).pipe(Effect.provide(AgentApi.layer));

await runMain(program, { dotEnv: true, name: "feed" });
