#!/usr/bin/env node
// Publish local drafts to the app: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all
// Reads meta.json, uploads the media (and a video thumbnail, made with ffmpeg when it is installed) straight to Vercel Blob,
// then creates or updates the draft. Unchanged media is not uploaded again. Publishing never posts: only your swipe does.
//
// meta.json: {title, caption, alts, numbers, source, kind: "video"|"still"|"text", aspect, media: "output/video.mp4", batch, quote}
// caption may be empty: the app shows the notes (numbers, source) and the alts as caption options you can tap.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { put } from "@vercel/blob/client";
import { api, die, findPiece, leadingInt, pieceDirs, PIECES } from "./lib.mjs";

const TYPES = {
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  mov: "video/quicktime",
  mp4: "video/mp4",
  png: "image/png",
  webm: "video/webm",
  webp: "image/webp",
};
const safe = (s) => String(s).replaceAll(/[^\w.-]/gu, "_");

const check = (dir) => {
  const id = path.basename(dir);
  const problems = [];
  let m;
  try {
    m = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf-8"));
  } catch (error) {
    return { id, problems: [`meta.json: ${error.message}`] };
  }
  const media = m.media ? path.join(dir, m.media) : null;
  if (m.media && !fs.existsSync(media)) {
    problems.push(`media missing: ${m.media}`);
  }
  if (media && !TYPES[media.split(".").pop().toLowerCase()]) {
    problems.push(`unsupported media type: ${m.media}`);
  }
  if (!m.media && !m.caption && !(m.alts || []).length && !m.numbers) {
    problems.push("nothing to show: no media, caption, alts or notes");
  }
  if (m.alts && !Array.isArray(m.alts)) {
    problems.push("alts must be a list of strings");
  }
  if (/https?:\/\//u.test(m.caption || "")) {
    console.warn(
      `feed: ${id}: the caption has a link. Links in the post body cost reach; put it in a reply.`,
    );
  }
  return { id, m, media, problems };
};

const thumbOf = (media) => {
  const f = path.join(os.tmpdir(), `feed-thumb-${process.pid}-${Date.now()}.jpg`);
  try {
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-ss",
      "1",
      "-i",
      media,
      "-frames:v",
      "1",
      "-vf",
      "scale=540:-2",
      f,
    ]);
    return fs.readFileSync(f);
  } catch {
    return null;
  } finally {
    fs.rmSync(f, { force: true });
  }
};

const uploadBlob = async (key, data, contentType) => {
  const t = await api("/api/agent/media/token", { body: { contentType, key }, method: "POST" });
  await put(key, data, {
    access: t.access,
    contentType,
    multipart: data.length > 20 * 1024 * 1024,
    token: t.token,
  });
  await api("/api/agent/media/commit", { body: { key }, method: "POST" });
};

const kindOf = (m, media) => {
  if (m.kind === "video" || m.kind === "still" || m.kind === "text") {
    return m.kind;
  }
  return media ? "still" : "text";
};

/** The quoted post as the app stores it; null clears a quote. */
const quoteOf = (q) => {
  if (q && q.url) {
    return {
      handle: q.handle || "",
      name: q.name || "",
      text: String(q.text || "").slice(0, 1200),
      url: q.url,
    };
  }
  return null;
};

/** The video thumbnail key: uploaded now unless the app has it, or null when ffmpeg could not make one. */
const thumbFor = async (base, media, have) => {
  const tk = `t/${base}.jpg`;
  if (have.has(tk)) {
    return { tk, uploaded: 0 };
  }
  const th = thumbOf(media);
  if (!th) {
    console.warn("feed: no ffmpeg, video posted without a thumbnail");
    return { tk: null, uploaded: 0 };
  }
  await uploadBlob(tk, th, "image/jpeg");
  return { tk, uploaded: 1 };
};

/** Upload a piece's media (and a video's thumbnail) unless the app already has that version. */
const uploadMediaOf = async ({ have, id, kind, media, metaMtime }) => {
  const st = fs.statSync(media);
  const mv = Math.round(st.mtimeMs / 1000);
  const ext = media.split(".").pop().toLowerCase();
  const type = TYPES[ext];
  const finalKind = type.startsWith("video/") ? "video" : kind;
  const base = `${safe(id)}-${mv}`;
  const mk = `m/${base}.${ext}`;
  let uploaded = 0;
  if (!have.has(mk)) {
    process.stdout.write(`uploading ${mk} (${(st.size / 1e6).toFixed(1)} MB)… `);
    await uploadBlob(mk, fs.readFileSync(media), type);
    uploaded += 1;
    console.log("done");
  }
  const thumb =
    finalKind === "video" ? await thumbFor(base, media, have) : { tk: null, uploaded: 0 };
  return {
    kind: finalKind,
    mk,
    tk: thumb.tk,
    uploaded: uploaded + thumb.uploaded,
    // a caption edit is a new version too
    version: Math.max(mv, metaMtime),
  };
};

/** Check one piece, upload what it needs, and build its draft item. */
const itemFor = async (dir, have) => {
  const c = check(dir);
  if (c.problems.length) {
    die(`${c.id} not published:\n  ${c.problems.join("\n  ")}`);
  }
  const { id, m, media } = c;
  const metaMtime = Math.round(fs.statSync(path.join(dir, "meta.json")).mtimeMs / 1000);
  const kind = kindOf(m, media);
  const up = media
    ? await uploadMediaOf({ have, id, kind, media, metaMtime })
    : { kind, mk: null, tk: null, uploaded: 0, version: metaMtime };
  const item = {
    alts: m.alts || [],
    aspect: m.aspect || null,
    batch: m.batch ?? null,
    caption: m.caption || "",
    created:
      m.created ||
      new Date(
        (media ? fs.statSync(media) : fs.statSync(path.join(dir, "meta.json"))).mtimeMs,
      ).toISOString(),
    id,
    kind: up.kind,
    media: up.mk,
    num: m.num ?? (leadingInt(id) || null),
    numbers: m.numbers || "",
    source: m.source || "",
    thumb: up.tk,
    title: m.title || "",
    version: up.version,
  };
  if (m.quote !== undefined) {
    item.quote = quoteOf(m.quote);
  }
  return { item, uploaded: up.uploaded };
};

/** Pieces are handled one after another, so upload progress prints in order and a bad piece stops the run. */
const collect = async (dirs, have, index = 0, items = [], uploaded = 0) => {
  if (index >= dirs.length) {
    return { items, uploaded };
  }
  const next = await itemFor(dirs[index], have);
  return collect(dirs, have, index + 1, [...items, next.item], uploaded + next.uploaded);
};

/** Send the items in batches of 50, one batch at a time. */
const sendItems = async (items, start = 0, added = 0, updated = 0) => {
  if (start >= items.length) {
    return { added, updated };
  }
  const r = await api("/api/agent/items", {
    body: { items: items.slice(start, start + 50) },
    method: "POST",
  });
  return sendItems(items, start + 50, added + r.added, updated + r.updated);
};

export const publish = async (dirs) => {
  const known = await api("/api/agent/media-keys");
  const have = new Set(known.keys);
  const { items, uploaded } = await collect(dirs, have);
  const { added, updated } = await sendItems(items);
  return { added, items: items.length, updated, uploaded };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (!args.length) {
    die("usage: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all");
  }
  const dirs = args.includes("--all")
    ? pieceDirs().map((d) => path.join(PIECES, d))
    : args.map((a) => findPiece(a) || die(`no piece "${a}"`));
  const r = await publish(dirs).catch((error) => die(error.message));
  console.log(JSON.stringify(r));
  for (const d of dirs) {
    console.log(`feed: ${path.basename(d)} is in the app`);
  }
}
