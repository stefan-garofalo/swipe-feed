#!/usr/bin/env node
// @ts-check
// Publish local drafts to the app: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all
// Reads meta.json, uploads the media (and a video thumbnail, made with ffmpeg when it is installed) straight to Vercel Blob,
// then creates or updates the draft. Unchanged media is not uploaded again. Publishing never posts: only your swipe does.
//
// meta.json: {title, caption, alts, numbers, source, kind: "video"|"still"|"text", aspect, media: "output/video.mp4", batch, quote}
// caption may be empty: the app shows the notes (numbers, source) and the alts as caption options you can tap.
// Same as `feed publish`; the work is in lib/publish.mjs.
import * as Effect from "effect/Effect";
import { AgentApi } from "./lib/agent-api.mjs";
import { CliFailure } from "./lib/failure.mjs";
import { runMain } from "./lib/main.mjs";
import { publishTargets } from "./lib/pieces.mjs";
import { publishAndReport } from "./lib/publish.mjs";
import { piecesDir } from "./lib/settings.mjs";

const USAGE = "usage: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all";

/**
 * @param {ReadonlyArray<string>} args the pieces to publish, or `--all`
 * @returns {Effect.Effect<number, CliFailure | import("./lib/api-failure.mjs").ApiFailure, AgentApi>} exit code 0
 */
const publishDrafts = (args) =>
  Effect.gen(function* () {
    if (args.length === 0) {
      return yield* new CliFailure({ message: USAGE });
    }
    yield* publishAndReport(yield* publishTargets(yield* piecesDir, args));
    return 0;
  });

const program = publishDrafts(process.argv.slice(2)).pipe(Effect.provide(AgentApi.layer));

await runMain(program, { dotEnv: true, name: "feed" });
