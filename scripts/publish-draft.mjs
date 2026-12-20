#!/usr/bin/env node
// Publish local drafts to the app: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all
// Reads meta.json, uploads the media (and a video thumbnail, made with ffmpeg when it is installed) straight to Vercel Blob,
// then creates or updates the draft. Unchanged media is not uploaded again. Publishing never posts: only your swipe does.
//
// meta.json: {title, caption, alts, numbers, source, kind: "video"|"still"|"text", aspect, media: "output/video.mp4", batch, quote}
// caption may be empty: the app shows the notes (numbers, source) and the alts as caption options you can tap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { put } from '@vercel/blob/client';
import { api, die, findPiece, pieceDirs, PIECES } from './lib.mjs';

const TYPES = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const safe = s => String(s).replace(/[^\w.\-]/g, '_');

function check(dir) {
  const id = path.basename(dir), problems = [];
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch (e) { return { id, problems: [`meta.json: ${e.message}`] }; }
  const media = m.media ? path.join(dir, m.media) : null;
  if (m.media && !fs.existsSync(media)) problems.push(`media missing: ${m.media}`);
  if (media && !TYPES[media.split('.').pop().toLowerCase()]) problems.push(`unsupported media type: ${m.media}`);
  if (!m.media && !m.caption && !(m.alts || []).length && !m.numbers) problems.push('nothing to show: no media, caption, alts or notes');
  if (m.alts && !Array.isArray(m.alts)) problems.push('alts must be a list of strings');
  if (/https?:\/\//.test(m.caption || '')) console.warn(`feed: ${id}: the caption has a link. Links in the post body cost reach; put it in a reply.`);
  return { id, m, media, problems };
}

function thumbOf(media) {
  const f = path.join(os.tmpdir(), `feed-thumb-${process.pid}-${Date.now()}.jpg`);
  try {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1', '-i', media, '-frames:v', '1', '-vf', 'scale=540:-2', f]);
    return fs.readFileSync(f);
  } catch { return null; } finally { fs.rmSync(f, { force: true }); }
}

async function uploadBlob(key, data, contentType) {
  const t = await api('/api/agent/media/token', { method: 'POST', body: { key, contentType } });
  await put(key, data, { access: t.access, token: t.token, contentType, multipart: data.length > 20 * 1024 * 1024 });
  await api('/api/agent/media/commit', { method: 'POST', body: { key } });
}

export async function publish(dirs) {
  const have = new Set((await api('/api/agent/media-keys')).keys);
  const items = []; let uploaded = 0;
  for (const dir of dirs) {
    const c = check(dir);
    if (c.problems.length) die(`${c.id} not published:\n  ${c.problems.join('\n  ')}`);
    const { id, m, media } = c, metaMtime = Math.round(fs.statSync(path.join(dir, 'meta.json')).mtimeMs / 1000);
    let mk = null, tk = null, kind = m.kind === 'video' || m.kind === 'still' || m.kind === 'text' ? m.kind : media ? 'still' : 'text', version = metaMtime;
    if (media) {
      const st = fs.statSync(media), mv = Math.round(st.mtimeMs / 1000), ext = media.split('.').pop().toLowerCase(), type = TYPES[ext];
      if (type.startsWith('video/')) kind = 'video';
      version = Math.max(mv, metaMtime); // a caption edit is a new version too
      const base = `${safe(id)}-${mv}`;
      mk = `m/${base}.${ext}`;
      if (!have.has(mk)) { process.stdout.write(`uploading ${mk} (${(st.size / 1e6).toFixed(1)} MB)… `); await uploadBlob(mk, fs.readFileSync(media), type); uploaded++; console.log('done'); }
      if (kind === 'video') {
        tk = `t/${base}.jpg`;
        if (!have.has(tk)) { const th = thumbOf(media); if (th) { await uploadBlob(tk, th, 'image/jpeg'); uploaded++; } else { tk = null; console.warn('feed: no ffmpeg, video posted without a thumbnail'); } }
      }
    }
    const quote = m.quote === undefined ? undefined : m.quote && m.quote.url ? { url: m.quote.url, handle: m.quote.handle || '', name: m.quote.name || '', text: String(m.quote.text || '').slice(0, 1200) } : null;
    items.push({
      id, num: m.num ?? (parseInt(id, 10) || null), batch: m.batch ?? null, title: m.title || '', caption: m.caption || '', alts: m.alts || [], numbers: m.numbers || '', source: m.source || '',
      kind, aspect: m.aspect || null, media: mk, thumb: tk, version, created: m.created || new Date((media ? fs.statSync(media) : fs.statSync(path.join(dir, 'meta.json'))).mtimeMs).toISOString(),
      ...(quote !== undefined ? { quote } : {}),
    });
  }
  let added = 0, updated = 0;
  for (let k = 0; k < items.length; k += 50) { const r = await api('/api/agent/items', { method: 'POST', body: { items: items.slice(k, k + 50) } }); added += r.added; updated += r.updated; }
  return { items: items.length, added, updated, uploaded };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (!args.length) die('usage: node scripts/publish-draft.mjs <pieces/NNN-slug | NNN> [...] | --all');
  const dirs = args.includes('--all') ? pieceDirs().map(d => path.join(PIECES, d)) : args.map(a => findPiece(a) || die(`no piece "${a}"`));
  const r = await publish(dirs).catch(e => die(e.message));
  console.log(JSON.stringify(r));
  for (const d of dirs) console.log(`feed: ${path.basename(d)} is in the app`);
}
