#!/usr/bin/env node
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
import fs from 'node:fs';
import path from 'node:path';
import { api, die, download, findPiece, pieceDirs, PIECES, ROOT } from './lib.mjs';
import { publish } from './publish-draft.mjs';

const USAGE = 'usage: feed new <slug> [--batch name] | publish <piece>... | --all | thread put <id> <file.json> | thread get <id> | pending | take <id> | ack <id> <status> [summary] | refs <id> | ledger [file] | rejections [--status open|settled|all] | settle <id>... [--note "..."]';
const [cmd, ...rest] = process.argv.slice(2), [a, b, c] = rest;

if (cmd === 'new') {
  if (!a) die('usage: feed new <slug> [--batch name]');
  const n = Math.max(0, ...pieceDirs().map(d => parseInt(d, 10) || 0)) + 1, name = `${String(n).padStart(3, '0')}-${a}`, dir = path.join(PIECES, name);
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ num: n, title: '', caption: '', alts: [], numbers: '', source: '', kind: 'still', aspect: 1, media: 'output/card.png', batch: b === '--batch' ? c : null, created: new Date().toISOString() }, null, 1));
  console.log(name);
} else if (cmd === 'publish') {
  const dirs = rest.includes('--all') ? pieceDirs().map(d => path.join(PIECES, d)) : rest.map(x => findPiece(x) || die(`no piece "${x}"`));
  if (!dirs.length) die(USAGE);
  console.log(JSON.stringify(await publish(dirs)));
  for (const d of dirs) console.log(`feed: ${path.basename(d)} is in the app`);
} else if (cmd === 'thread') {
  const id = b || die(USAGE);
  if (a === 'get') {
    const { thread: t } = await api('/api/agent/thread/' + encodeURIComponent(id));
    console.log(JSON.stringify({ title: t.title, batch: t.batch, status: t.status, parts: t.parts.map(p => ({ ...(p.num != null ? { num: p.num } : {}), text: p.text, ...(p.url ? { url: p.url } : {}) })) }, null, 1));
  } else if (a === 'put') {
    const file = c || die(USAGE); let d;
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`${file}: ${e.message}`); }
    if (!Array.isArray(d.parts) || !d.parts.length) die('a thread needs parts: [{num, text}]');
    const bad = d.parts.flatMap((p, i) => !String(p.text || '').trim() && p.num == null ? [`part ${i + 1} is empty`] : []);
    if (bad.length) die(bad.join('\n'));
    const r = await api('/api/agent/thread', { method: 'POST', body: { id, title: d.title, batch: d.batch, parts: d.parts } });
    if (r.skipped?.length) console.log('left out (publish these first): ' + JSON.stringify(r.skipped));
    console.log(`feed: thread ${id} is in the app as one card, ${r.thread.parts.length} posts`);
  } else die(USAGE);
} else if (cmd === 'pending') {
  const { requests } = await api('/api/agent/pending');
  for (const r of requests) console.log(JSON.stringify({ id: r.id, kind: r.kind, piece: r.num ?? (r.payload.thread ? 'thread ' + r.payload.thread : null), title: r.title ?? r.payload.title ?? '', text: r.payload.text || '', count: r.payload.count, images: r.images }));
  if (!requests.length) console.log('nothing waiting');
} else if (cmd === 'take') {
  const r = await api('/api/agent/claim', { method: 'POST', body: { id: a || die(USAGE) } });
  console.log(r.ok ? 'claimed ' + a : 'already taken or not waiting');
  if (!r.ok) process.exit(3);
} else if (cmd === 'ack') {
  if (!a || !b) die('usage: feed ack <id> <working|done|failed> ["summary"]');
  await api('/api/agent/status', { method: 'POST', body: { id: a, status: b, result: c || null } });
  console.log('ok', a, b);
} else if (cmd === 'refs') {
  const { requests } = await api('/api/agent/pending').catch(() => ({ requests: [] }));
  const r = requests.find(x => x.id === a);
  const keys = r ? r.payload.images || [] : rest.slice(1);
  if (!keys.length) die(r ? 'that request has no reference images' : 'request not waiting; pass the image keys after the id');
  for (const [i, k] of keys.entries()) console.log(await download('/api/media/' + k, path.join(ROOT, 'refs', a, `${i + 1}${path.extname(k) || '.jpg'}`)));
} else if (cmd === 'ledger') {
  const l = await api('/api/agent/ledger');
  if (a) { fs.writeFileSync(a, JSON.stringify(l, null, 1)); console.log(`wrote ${Object.keys(l).length} entries to ${a}`); } else console.log(JSON.stringify(l, null, 1));
} else if (cmd === 'rejections') {
  const i = rest.indexOf('--status');
  const status = i >= 0 ? (rest[i + 1] || die('usage: feed rejections [--status open|settled|all]')) : 'open';
  const { rejections } = await api('/api/agent/rejections?status=' + encodeURIComponent(status));
  for (const r of rejections) {
    console.log(JSON.stringify({
      id: r.id, itemId: r.itemId, status: r.status, reason: r.reason,
      title: r.title, batch: r.batch, caption: r.caption, num: r.num,
      settledAt: r.settledAt, settlementNote: r.settlementNote, createdAt: r.createdAt,
    }));
  }
  if (!rejections.length) console.log('nothing ' + (status === 'all' ? 'recorded' : status));
} else if (cmd === 'settle') {
  const noteIdx = rest.indexOf('--note');
  const note = noteIdx >= 0 ? rest[noteIdx + 1] : undefined;
  if (noteIdx >= 0 && note == null) die('usage: feed settle <id>... [--note "..."]');
  const ids = rest.filter((x, i) => x !== '--note' && i !== noteIdx + 1);
  if (!ids.length) die('usage: feed settle <id>... [--note "..."]');
  const r = await api('/api/agent/rejections/settle', { method: 'POST', body: { ids, ...(note != null ? { note } : {}) } });
  console.log(JSON.stringify({ settled: r.settled, alreadySettled: r.alreadySettled, rejections: r.rejections }));
} else die(USAGE);
