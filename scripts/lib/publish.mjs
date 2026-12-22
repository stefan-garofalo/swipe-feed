// @ts-check
// Publish local drafts to the app: check each meta.json, upload its media (and a video thumbnail, made with ffmpeg
// when it is installed) straight to Vercel Blob, then create or update the drafts. Unchanged media is not uploaded
// again. Publishing never posts: only a swipe does.
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { put } from "@vercel/blob/client";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AgentApi } from "./agent-api.mjs";
import { CliFailure, messageOf } from "./failure.mjs";
import { exists, parseJson, readBytes, readText, removeFile, stat } from "./files.mjs";
import { leadingInt } from "./pieces.mjs";
import {
  Ignored,
  ItemsAnswer,
  MediaKeysAnswer,
  isBlank,
  metaProblems,
  PieceMeta,
  UploadTokenAnswer,
} from "./schemas.mjs";

/** Media types the app takes, by file extension. */
const TYPES = new Map([
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["mov", "video/quicktime"],
  ["mp4", "video/mp4"],
  ["png", "image/png"],
  ["webm", "video/webm"],
  ["webp", "image/webp"],
]);

/** Blob uploads above this size go in parts. */
const MULTIPART_BYTES = 20 * 1024 * 1024;

/** Items per `POST /api/agent/items`. */
const ITEMS_PER_CALL = 50;

/**
 * @typedef {import("./api-failure.mjs").ApiFailure} ApiFailure
 * @typedef {Schema.Schema.Type<typeof PieceMeta>} Meta
 */

/**
 * @typedef {import("./schemas.mjs").DraftValue} DraftValue
 */

/**
 * @typedef {object} Quote
 * @property {DraftValue} handle the quoted account's handle
 * @property {DraftValue} name the quoted account's name
 * @property {string} text the quoted post's text (1200 characters at most)
 * @property {DraftValue} url the quoted post
 */

/**
 * The draft as `POST /api/agent/items` takes it. Values from meta.json go as they are; the app converts them.
 * @typedef {object} Item
 * @property {ReadonlyArray<string>} alts caption options
 * @property {DraftValue | null} aspect width / height
 * @property {DraftValue | null} batch the batch name
 * @property {DraftValue} caption the caption
 * @property {DraftValue} created ISO time
 * @property {string} id the piece's folder name
 * @property {string} kind still, video or text
 * @property {string | null} media the media's Blob key
 * @property {DraftValue | null} num the piece number
 * @property {DraftValue} numbers the concept notes
 * @property {DraftValue} source the source
 * @property {string | null} thumb the video thumbnail's Blob key
 * @property {DraftValue} title the label
 * @property {number} version the newest of the media's and meta.json's times, in seconds
 * @property {Quote | null} [quote] the quoted post; null removes the quote, no key keeps it
 * @property {Schema.Schema.Type<typeof import("./schemas.mjs").ChangePlan>} [changePlan] regeneration plan
 */

/**
 * @param {DraftValue | null | undefined} value a meta.json value
 * @returns {DraftValue} it, or "" when blank (the old `value || ""`)
 */
const orEmpty = (value) => (isBlank(value) ? "" : value);

/**
 * @param {string} file a path
 * @returns {string} its extension, lower case, without the dot
 */
const extensionOf = (file) => (file.split(".").pop() ?? "").toLowerCase();

/**
 * @param {string} text any name
 * @returns {string} it with every character outside `[\w.-]` replaced by `_`
 */
const safe = (text) => text.replaceAll(/[^\w.-]/gu, "_");

/**
 * @param {number} ms a file time
 * @returns {number} it in whole seconds
 */
const seconds = (ms) => Math.round(ms / 1000);

/**
 * @typedef {object} Checked
 * @property {string} id the piece's folder name
 * @property {Meta} meta its meta.json
 * @property {string | null} media the media file's path
 * @property {ReadonlyArray<string>} problems why it cannot be published (none when it can)
 */

/**
 * Reads and checks a piece's meta.json. A caption with a link only warns.
 * @param {string} dir the piece's folder
 * @returns {Effect.Effect<Checked>} the piece and its problems
 */
const check = (dir) =>
  Effect.gen(function* () {
    const id = path.basename(dir);
    const read = yield* readText(path.join(dir, "meta.json")).pipe(
      Effect.flatMap(parseJson),
      Effect.result,
    );
    if (read._tag === "Failure") {
      return { id, media: null, meta: {}, problems: [`meta.json: ${read.failure.message}`] };
    }
    const decoded = yield* Effect.result(
      Schema.decodeUnknownEffect(PieceMeta)(read.success, { errors: "all" }),
    );
    if (decoded._tag === "Failure") {
      return { id, media: null, meta: {}, problems: metaProblems(decoded.failure) };
    }
    const meta = decoded.success;
    const mediaName = meta.media ?? "";
    const media = mediaName === "" ? null : path.join(dir, mediaName);
    const problems = [];
    if (media !== null && !(yield* exists(media))) {
      problems.push(`media missing: ${mediaName}`);
    }
    if (media !== null && !TYPES.has(extensionOf(media))) {
      problems.push(`unsupported media type: ${mediaName}`);
    }
    if (
      media === null &&
      isBlank(meta.caption) &&
      (meta.alts ?? []).length === 0 &&
      isBlank(meta.numbers)
    ) {
      problems.push("nothing to show: no media, caption, alts or notes");
    }
    if (/https?:\/\//u.test(String(orEmpty(meta.caption)))) {
      yield* Console.warn(
        `feed: ${id}: the caption has a link. Links in the post body cost reach; put it in a reply.`,
      );
    }
    return { id, media, meta, problems };
  });

/**
 * Uploads one file to Blob with a token the app scopes to its key, then records it in the app.
 * @param {string} key the Blob pathname (`m/...` or `t/...`)
 * @param {Buffer} data the bytes
 * @param {string} contentType its media type
 * @returns {Effect.Effect<void, CliFailure | ApiFailure, AgentApi>} done when committed
 */
const uploadBlob = (key, data, contentType) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const grant = yield* api.call(
      { body: { contentType, key }, method: "POST", path: "/api/agent/media/token" },
      UploadTokenAnswer,
    );
    yield* Effect.tryPromise({
      catch: (cause) => new CliFailure({ message: messageOf(cause) }),
      try: () =>
        put(key, data, {
          access: grant.access,
          contentType,
          multipart: data.length > MULTIPART_BYTES,
          token: grant.token,
        }),
    });
    yield* api.call({ body: { key }, method: "POST", path: "/api/agent/media/commit" }, Ignored);
  });

/**
 * A 540 px wide frame at 1 s, made with ffmpeg; none when ffmpeg is missing or fails.
 * @param {string} media the video's path
 * @returns {Effect.Effect<import("effect/Option").Option<Buffer>>} the JPEG
 */
const thumbOf = (media) =>
  Effect.gen(function* () {
    const file = path.join(
      os.tmpdir(),
      `feed-thumb-${process.pid}-${yield* Clock.currentTimeMillis}.jpg`,
    );
    const args = ["-y", "-v", "error", "-ss", "1", "-i", media];
    /** @type {Effect.Effect<void, CliFailure>} */
    const ffmpeg = Effect.callback((resume) => {
      execFile("ffmpeg", [...args, "-frames:v", "1", "-vf", "scale=540:-2", file], (failure) => {
        resume(
          failure === null
            ? Effect.void
            : Effect.fail(new CliFailure({ message: failure.message })),
        );
      });
    });
    return yield* ffmpeg.pipe(
      Effect.andThen(readBytes(file)),
      Effect.option,
      Effect.ensuring(removeFile(file)),
    );
  });

/**
 * @typedef {object} Uploaded
 * @property {string} kind the item's kind (a video file makes it "video")
 * @property {string | null} mediaKey the media's Blob key
 * @property {string | null} thumbKey the thumbnail's Blob key
 * @property {number} uploaded files uploaded now
 * @property {number} version the item version
 */

/**
 * The video thumbnail key: uploaded now unless the app has it, or null when ffmpeg could not make one.
 * @param {string} base the versioned piece name
 * @param {string} media the video's path
 * @param {ReadonlySet<string>} have the keys the app has
 * @returns {Effect.Effect<{ readonly key: string | null, readonly uploaded: number }, CliFailure | ApiFailure, AgentApi>} the key
 */
const thumbFor = (base, media, have) =>
  Effect.gen(function* () {
    const key = `t/${base}.jpg`;
    if (have.has(key)) {
      return { key, uploaded: 0 };
    }
    const thumb = yield* thumbOf(media);
    if (thumb._tag === "None") {
      yield* Console.warn("feed: no ffmpeg, video posted without a thumbnail");
      return { key: null, uploaded: 0 };
    }
    yield* uploadBlob(key, thumb.value, "image/jpeg");
    return { key, uploaded: 1 };
  });

/**
 * Uploads a piece's media (and a video's thumbnail) unless the app already has that version.
 * @param {ReadonlySet<string>} have the keys the app has
 * @param {string} id the piece's folder name
 * @param {string} kind the kind from meta.json
 * @param {string} media the media's path
 * @param {number} metaTime meta.json's time in seconds
 * @returns {Effect.Effect<Uploaded, CliFailure | ApiFailure, AgentApi>} the keys
 */
const uploadMediaOf = (have, id, kind, media, metaTime) =>
  Effect.gen(function* () {
    const stats = yield* stat(media);
    const mediaTime = seconds(stats.mtimeMs);
    const ext = extensionOf(media);
    const type = TYPES.get(ext) ?? "";
    const finalKind = type.startsWith("video/") ? "video" : kind;
    const base = `${safe(id)}-${mediaTime}`;
    const mediaKey = `m/${base}.${ext}`;
    let uploaded = 0;
    if (!have.has(mediaKey)) {
      const size = (stats.size / 1e6).toFixed(1);
      yield* Effect.sync(() => process.stdout.write(`uploading ${mediaKey} (${size} MB)… `));
      yield* uploadBlob(mediaKey, yield* readBytes(media), type);
      uploaded += 1;
      yield* Console.log("done");
    }
    const thumb =
      finalKind === "video" ? yield* thumbFor(base, media, have) : { key: null, uploaded: 0 };
    return {
      kind: finalKind,
      mediaKey,
      thumbKey: thumb.key,
      uploaded: uploaded + thumb.uploaded,
      // a caption edit is a new version too
      version: Math.max(mediaTime, metaTime),
    };
  });

/**
 * @param {Meta} meta the piece's meta.json
 * @param {string | null} media the media's path
 * @returns {string} still, video or text
 */
const kindOf = (meta, media) => {
  if (meta.kind === "video" || meta.kind === "still" || meta.kind === "text") {
    return meta.kind;
  }
  return media === null ? "text" : "still";
};

/**
 * The quoted post as the app stores it; null clears a quote.
 * @param {Meta["quote"]} quote meta.json's quote
 * @returns {Quote | null} the quote to send
 */
const quoteOf = (quote) => {
  const url = quote?.url;
  if (quote === null || quote === undefined || isBlank(url)) {
    return null;
  }
  return {
    handle: orEmpty(quote.handle),
    name: orEmpty(quote.name),
    text: String(orEmpty(quote.text)).slice(0, 1200),
    url,
  };
};

/**
 * Checks one piece, uploads what it needs, and builds its draft item. A piece with problems stops the run.
 * @param {string} dir the piece's folder
 * @param {ReadonlySet<string>} have the keys the app has
 * @returns {Effect.Effect<{ readonly item: Item, readonly uploaded: number }, CliFailure | ApiFailure, AgentApi>} the item
 */
const itemFor = (dir, have) =>
  Effect.gen(function* () {
    const { id, media, meta, problems } = yield* check(dir);
    if (problems.length > 0) {
      return yield* new CliFailure({
        message: `${id} not published:\n  ${problems.join("\n  ")}`,
      });
    }
    const metaStats = yield* stat(path.join(dir, "meta.json"));
    const metaTime = seconds(metaStats.mtimeMs);
    const kind = kindOf(meta, media);
    const up =
      media === null
        ? { kind, mediaKey: null, thumbKey: null, uploaded: 0, version: metaTime }
        : yield* uploadMediaOf(have, id, kind, media, metaTime);
    const created = isBlank(meta.created)
      ? new Date((media === null ? metaStats : yield* stat(media)).mtimeMs).toISOString()
      : meta.created;
    const numFromId = leadingInt(id);
    /** @type {Item} */
    const item = {
      alts: meta.alts ?? [],
      aspect: isBlank(meta.aspect) ? null : meta.aspect,
      batch: meta.batch ?? null,
      caption: orEmpty(meta.caption),
      created,
      id,
      kind: up.kind,
      media: up.mediaKey,
      num: meta.num ?? (Number.isNaN(numFromId) || numFromId === 0 ? null : numFromId),
      numbers: orEmpty(meta.numbers),
      source: orEmpty(meta.source),
      thumb: up.thumbKey,
      title: orEmpty(meta.title),
      version: up.version,
    };
    /** @type {Item} */
    let out = "quote" in meta ? { ...item, quote: quoteOf(meta.quote) } : item;
    if (meta.changePlan !== undefined) {
      out = { ...out, changePlan: meta.changePlan };
    }
    return { item: out, uploaded: up.uploaded };
  });

/**
 * @typedef {object} PublishSummary
 * @property {number} added new drafts
 * @property {number} items drafts sent
 * @property {number} updated changed drafts
 * @property {number} uploaded files uploaded
 */

/**
 * Publishes the pieces one after another (upload progress prints in order; a bad piece stops the run), then sends
 * the drafts in calls of 50.
 */
export const publish = Effect.fn("feed.publish")(
  /**
   * @param {ReadonlyArray<string>} dirs the pieces' folders
   * @yields {Effect.Effect<unknown, CliFailure | ApiFailure, AgentApi>} each step
   * @returns {Effect.fn.Return<PublishSummary, CliFailure | ApiFailure, AgentApi>} the counts
   */
  function* (dirs) {
    const api = yield* AgentApi;
    const known = yield* api.call(
      { method: "GET", path: "/api/agent/media-keys" },
      MediaKeysAnswer,
    );
    const have = new Set(known.keys);
    const built = yield* Effect.forEach(dirs, (dir) => itemFor(dir, have));
    const items = built.map(({ item }) => item);
    const sent = yield* Effect.forEach(Array.chunksOf(items, ITEMS_PER_CALL), (chunk) =>
      api.call({ body: { items: chunk }, method: "POST", path: "/api/agent/items" }, ItemsAnswer),
    );
    return {
      added: sent.reduce((sum, answer) => sum + answer.added, 0),
      items: items.length,
      updated: sent.reduce((sum, answer) => sum + answer.updated, 0),
      uploaded: built.reduce((sum, { uploaded }) => sum + uploaded, 0),
    };
  },
);

/**
 * Publishes the pieces and prints the counts, then one line per piece.
 * @param {ReadonlyArray<string>} dirs the pieces' folders
 * @returns {Effect.Effect<void, CliFailure | ApiFailure, AgentApi>} done when all are in the app
 */
export const publishAndReport = (dirs) =>
  Effect.gen(function* () {
    yield* Console.log(JSON.stringify(yield* publish(dirs)));
    for (const dir of dirs) {
      yield* Console.log(`feed: ${path.basename(dir)} is in the app`);
    }
  });
