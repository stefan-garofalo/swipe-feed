// The swipe feed's behaviour, ported from site/worker/app.html. Same interactions and merge rules; what changed:
// Schedule (next hot-hours slot) is the default when you post, captions can start empty with notes and caption
// options as chips, uploads go straight to Vercel Blob, and sign-in is the app's own passcode page.
import { upload } from '@vercel/blob/client';
import { X_POST, quoteUrl, xLength } from '@/lib/x/text';

type Card = Record<string, any> & { id: string };
type El = HTMLInputElement;

export function startFeed(): () => void {
  const ac = new AbortController(), signal = ac.signal, timers: number[] = [];
  const $ = (s: string) => document.querySelector(s) as El;
  const $$ = (s: string, root: ParentNode = document) => [...root.querySelectorAll(s)] as El[];

  let ITEMS: Card[] = [], idx = 0, current: HTMLElement | null = null, sheetOpen: string | null = null, toastTimer = 0, undoFn: null | (() => void) = null, batchN = 10;
  let when: 'auto' | 'at' | 'now' = 'auto';
  let feedSig: string | null = null, reqSig: string | null = null, wantMerge = false, merging = false, busy = false;
  const handled = new Map<string, number>();
  let CAP_MAX = 280, TZ = 'Europe/Rome', SCHED: Record<string, any> = {}, BLOB_ACCESS: 'public' | 'private' = 'private';

  // Phone networks drop requests ("Failed to fetch") after sleep or a wifi/cell switch: retry those with backoff and a fresh connection.
  async function api(p: string, b?: unknown): Promise<any> {
    let r: Response | undefined;
    for (let i = 0; ; i++) {
      try { r = await fetch(p, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), cache: 'no-store' } : { cache: 'no-store' }); break; }
      catch { if (i >= 3) throw new Error('No connection to the feed server, tap again'); await new Promise(res => setTimeout(res, [600, 1500, 3000][i])); }
    }
    if (r!.status === 401) { location.href = '/login'; throw new Error('sign in'); }
    const j = await r!.json().catch(() => ({}));
    if (!r!.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  function toast(t: string, undo?: (() => void) | null, ms?: number) {
    $('#toastT').textContent = t; undoFn = undo || null;
    $('#toast').classList.toggle('u', !!undo); $('#toast').classList.add('on');
    clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { $('#toast').classList.remove('on'); undoFn = null; }, ms || (undo ? 5000 : 2600));
  }
  $('#toastU').onclick = () => { const f = undoFn; $('#toast').classList.remove('on'); undoFn = null; f && f(); };
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const fmtTime = (iso: string) => {
    const d = new Date(iso), t = new Date(), o = { timeZone: TZ };
    const same = (a: Date, b: Date) => a.toLocaleDateString('en-CA', o) === b.toLocaleDateString('en-CA', o);
    const day = same(d, t) ? 'Today' : same(d, new Date(+t + 864e5)) ? 'Tomorrow' : d.toLocaleDateString([], { ...o, weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== t.getFullYear() ? { year: 'numeric' as const } : {}) });
    return day + ' ' + d.toLocaleTimeString([], { ...o, hour: 'numeric', minute: '2-digit' });
  };
  const ago = (iso: string) => { const m = (Date.now() - +new Date(iso)) / 60000; return m < 1 ? 'just now' : m < 60 ? Math.round(m) + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
  const fmtMin = (m: number) => m >= 60 && m % 60 === 0 ? (m / 60) + ' h' : m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min';
  const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^\w-]/g, '');

  // ---------- X account (OAuth 2.0) ----------
  // The header pill appears only when posting needs it; the Activity sheet always shows the account.
  let XS: Record<string, any> | null = null;
  function showX(x: Record<string, any>) {
    XS = x;
    const needMedia = !!x.connected && !x.canUploadMedia;
    const need = (!x.connected && (!x.dryRun || !!x.needsReconnect)) || needMedia;
    $('#bX').hidden = !need; $('#bX').classList.toggle('need', need);
    $('#bX').textContent = (x.needsReconnect || needMedia) ? 'Reconnect X' : 'Connect X';
    const who = $('#xWho');
    who.textContent = x.connected
      ? (x.canUploadMedia ? `Connected as @${x.username}` : `Connected as @${x.username} · no media upload: tap Reconnect X`)
      : x.needsReconnect ? `@${x.username || '?'} needs reconnecting` : !x.configured ? 'Not set up: add X_CLIENT_ID and X_CLIENT_SECRET' : x.dryRun ? 'Not connected (dry run: not needed yet)' : 'Not connected';
    who.classList.toggle('bad', (!x.connected && !x.dryRun) || needMedia);
    $('#xBtn').textContent = needMedia ? 'Reconnect' : x.connected ? 'Disconnect' : x.needsReconnect ? 'Reconnect' : 'Connect';
    $('#xBtn').classList.toggle('on', !x.connected || needMedia);
    ($('#xBtn') as El).disabled = !x.configured && !x.connected;
  }
  const connectX = () => { if (XS && !XS.configured) return toast('Set X_CLIENT_ID and X_CLIENT_SECRET in Vercel first', null, 5000); location.href = '/api/x/connect'; };
  $('#bX').onclick = connectX;
  $('#xBtn').onclick = async () => {
    if (!XS?.connected || !XS.canUploadMedia) return connectX();
    if (!confirm(`Disconnect @${XS.username}? Scheduled posts wait until you connect again.`)) return;
    try { const r = await api('/api/x/disconnect', {}); showX(r.x); toast('X disconnected'); } catch (e) { toast((e as Error).message); }
  };

  // ---------- Web Push (Activity toggle) ----------
  // iOS Safari only delivers push from an installed Home Screen app; other browsers work from a tab.
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || !!(navigator as unknown as { standalone?: boolean }).standalone;
  const urlB64ToUint8 = (b64: string) => {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4), raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out;
  };
  let pushOn = false, pushBusy = false, pushCfg = false;
  function showPush(opts: { configured: boolean; subscribed: boolean; hint?: string }) {
    pushCfg = opts.configured; pushOn = opts.subscribed;
    const who = $('#pushWho'), btn = $('#pushBtn');
    if (!who || !btn) return;
    who.classList.remove('bad', 'hint');
    if (!opts.configured) { who.textContent = 'Not set up: add VAPID keys in Vercel'; who.classList.add('hint'); btn.textContent = 'Off'; btn.classList.remove('on'); (btn as El).disabled = true; return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { who.textContent = 'This browser does not support Web Push'; who.classList.add('hint'); btn.textContent = 'Off'; btn.classList.remove('on'); (btn as El).disabled = true; return; }
    if (isIOS && !isStandalone()) { who.textContent = 'On iPhone: Share → Add to Home Screen, then open the app and turn this on'; who.classList.add('hint'); btn.textContent = 'Off'; btn.classList.remove('on'); (btn as El).disabled = true; return; }
    who.textContent = opts.hint || (opts.subscribed ? 'On: notified when new drafts land' : 'Off: tap to enable on this device');
    if (opts.hint) who.classList.add('hint');
    btn.textContent = opts.subscribed ? 'On' : 'Off'; btn.classList.toggle('on', !opts.subscribed); (btn as El).disabled = pushBusy;
  }
  async function pushEndpoint(): Promise<string | null> {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      return sub?.endpoint || null;
    } catch { return null; }
  }
  async function refreshPush() {
    if (!$('#pushBtn')) return;
    try {
      const ep = await pushEndpoint();
      const q = ep ? `?endpoint=${encodeURIComponent(ep)}` : '';
      const d = await api('/api/push/status' + q);
      showPush({ configured: !!d.configured, subscribed: !!d.subscribed });
    } catch { showPush({ configured: false, subscribed: false, hint: 'Could not check push status' }); }
  }
  async function enablePush() {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { showPush({ configured: true, subscribed: false, hint: 'Permission denied — allow notifications in browser settings' }); return; }
    const { publicKey } = await api('/api/push/vapid');
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(publicKey) });
    const json = sub.toJSON();
    await api('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent });
    showPush({ configured: true, subscribed: true });
    toast('Push notifications on');
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      try { await api('/api/push/unsubscribe', { endpoint: sub.endpoint }); } catch { /* still drop local */ }
      try { await sub.unsubscribe(); } catch { /* ignore */ }
    }
    showPush({ configured: true, subscribed: false });
    toast('Push notifications off');
  }
  $('#pushBtn').onclick = async () => {
    if (pushBusy || (pushBtnDisabled())) return;
    pushBusy = true; ($('#pushBtn') as El).disabled = true;
    try { if (pushOn) await disablePush(); else await enablePush(); }
    catch (e) { toast((e as Error).message); await refreshPush(); }
    finally { pushBusy = false; ($('#pushBtn') as El).disabled = false; }
  };
  const pushBtnDisabled = () => !pushCfg || (isIOS && !isStandalone()) || !('PushManager' in window);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* offline / first load */ });
  }
  refreshPush();
  // Back from X: say how it went, then clean the address bar.
  {
    const q = new URLSearchParams(location.search), how = q.get('x');
    if (how) {
      history.replaceState(null, '', location.pathname);
      timers.push(window.setTimeout(() => how === 'connected' ? toast(`Connected as @${q.get('as') || ''}`, null, 4000) : toast(q.get('reason') || 'Connecting X failed', null, 7000), 600));
    }
  }

  // ---------- feed ----------
  async function load() {
    try {
      const d = await api('/api/feed');
      ITEMS = d.items; idx = 0;
      showStatus(d);
      render();
    } catch (e) { if ((e as Error).message !== 'sign in') toast((e as Error).message); }
  }
  let SPACING = 150, spacingDirty = false;
  const SPACING_STEPS = [30, 60, 90, 120, 150, 180, 210, 240, 300, 360];
  function showSpacing() {
    if (!$('#holdMin')) return;
    $('#holdMin').textContent = fmtMin(SPACING);
    $('#hhWin').textContent = `Schedule picks hot hours, ${windowText()}`;
    ($('#holdMinus') as El).disabled = SPACING <= SPACING_STEPS[0]; ($('#holdPlus') as El).disabled = SPACING >= SPACING_STEPS[SPACING_STEPS.length - 1];
  }
  function showStatus(d: any) {
    if (d.captionMax > 0) CAP_MAX = d.captionMax;
    if (d.blobAccess) BLOB_ACCESS = d.blobAccess;
    if (d.x) showX(d.x);
    if (d.schedule) { SCHED = d.schedule; TZ = d.schedule.timeZone || TZ; if (!spacingDirty && d.schedule.spacingMin) SPACING = d.schedule.spacingMin; $('#dry').hidden = !d.schedule.dryRun; }
    showSpacing();
    // The server posts by itself now. Warn only when something is actually waiting on a part that hasn't checked in.
    const warn: string[] = [];
    const late = (iso: string | null, min: number) => !!iso && Date.now() - +new Date(iso) > min * 60000;
    if (late(d.dueSince, 20) && (!d.publisher || late(d.publisher.at, 20))) warn.push(`Posts are waiting: the publisher last ran ${d.publisher ? ago(d.publisher.at) : 'never'}. Check the cron job and CRON_SECRET.`);
    if (XS && !XS.dryRun && !XS.connected && d.dueSince) warn.push(XS.needsReconnect ? 'Posts are waiting: X needs reconnecting. Tap Reconnect X.' : 'Posts are waiting: connect your X account. Tap Connect X.');
    if (XS && XS.connected && !XS.canUploadMedia) warn.push('X is connected without media upload access. Tap Reconnect X so card images can attach.');
    if (late(d.waitingSince, 10) && !d.webhook && (!d.agent || late(d.agent.at, 10))) warn.push(d.agent ? `Your agent last checked in ${ago(d.agent.at)}. Edit and batch requests wait until it's back.` : 'Your agent has not checked in yet. Edit and batch requests wait for it.');
    if ('open' in d || 'failed' in d) { $('#actDot').hidden = !d.open; $('#actDot').classList.toggle('bad', d.failed > 0); }
    if ('dueSince' in d || 'waitingSince' in d) { $('#warn').style.display = warn.length ? 'block' : 'none'; $('#warn').textContent = warn.join(' '); }
  }
  // Live updates: new and re-rendered pieces appear without a reload. The front card stays put; merges wait during a drag, swipe or open sheet.
  const midAction = () => busy || !!sheetOpen || !!(current && current.classList.contains('drag'));
  async function mergeFeed() {
    if (midAction() || merging) { wantMerge = true; return; }
    merging = true; wantMerge = false;
    try {
      const d = await api('/api/feed');
      if (midAction()) { wantMerge = true; return; }
      const t = Date.now(); handled.forEach((at, id) => { if (t - at > 20000) handled.delete(id); });
      const was = ITEMS[idx], wasNext = ITEMS[idx + 1], list: Card[] = d.items.filter((x: Card) => !handled.has(x.id));
      if (gridOn()) { ITEMS = list; idx = 0; showStatus(d); return render(); } // grid: server order, tiles that didn't change stay as they are
      const cur = was && list.find(x => x.id === was.id);
      ITEMS = cur ? [cur, ...list.filter(x => x !== cur)] : list; idx = 0;
      showStatus(d);
      const sameCur = cur && cur.version === was.version && current, next = ITEMS[1];
      if (!sameCur) return render();
      $('#n').textContent = String(ITEMS.length);
      if ((next && next.id) === (wasNext && wasNext.id) && (next && next.version) === (wasNext && wasNext.version)) return;
      $$('.card.back').forEach(c => c.remove());
      if (next) { const b = cardEl(next); b.classList.add('back'); $('#stack').prepend(b); }
    } catch { } finally { merging = false; }
  }
  async function pulse() {
    if (document.hidden) return;
    try {
      const r = await fetch('/api/pulse', { cache: 'no-store' }); if (!r.ok) { if (r.status === 401) location.href = '/login'; return; }
      const d = await r.json(); showStatus(d);
      if (reqSig !== null && d.reqs !== reqSig && sheetOpen === '#shAct') openAct();
      reqSig = d.reqs;
      if (feedSig !== null && d.feed !== feedSig) await mergeFeed();
      feedSig = d.feed;
      if (wantMerge) mergeFeed();
    } catch { }
  }
  const mediaHtml = (m: Card, opts = '') => m.kind === 'video'
    ? `<video src="${esc(m.media)}" poster="${esc(m.thumb || '')}" muted loop playsinline preload="metadata"${opts}></video>`
    : `<img src="${esc(m.media)}" alt="">`;
  function threadCardEl(it: Card) {
    const c = document.createElement('div'); c.className = 'card th';
    const first = it.parts.find((p: Card) => p.media), n = it.parts.length, ratio = first && first.aspect ? 1 / first.aspect : 1;
    const media = !first ? `<div class="textcard">${esc(it.parts[0]?.text || it.title)}</div>` : mediaHtml(first);
    c.innerHTML = `<div class="media" style="aspect-ratio:${ratio}">${media}<div class="stamp r">OPEN</div><div class="stamp l">SKIP</div><div class="stamp u">LATER</div></div>
      <div class="txt"><div class="thstrip">${it.parts.slice(0, 12).map((p: Card) => p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : '<div class="tx">Aa</div>').join('')}</div>
      <p class="cap">${esc(it.parts[0]?.text || it.title)}</p>
      <div class="meta">${it.deferred ? '<span class="tag">Later</span>' : ''}<span class="tag">Thread · ${n} posts</span>${esc(it.title)}</div>
      <button class="thopen">Open thread</button></div>`;
    (c.querySelector('.thopen') as HTMLElement).onclick = e => { e.stopPropagation(); openThread(it); };
    return c;
  }
  function cardEl(it: Card) {
    if (it.thread) return threadCardEl(it);
    const c = document.createElement('div'); c.className = 'card';
    const ratio = it.media && it.aspect ? 1 / it.aspect : it.media ? 1 : 16 / 9;
    const media = !it.media ? `<div class="textcard">${esc(it.title || it.numbers || 'Text post')}</div>` : it.kind === 'video'
      ? mediaHtml(it) + `<button class="snd" aria-label="Sound"><svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M16 9l5 6M21 9l-5 6"/></svg></button>`
      : mediaHtml(it);
    const extra = [it.numbers && `<p>${esc(it.numbers)}</p>`, it.source && `<p>Source: ${esc(it.source)}</p>`, ...(it.alts || []).map((a: string) => `<p>“${esc(a)}”</p>`)].filter(Boolean).join('');
    // A draft may come with notes and caption options but no caption: show the notes so the card still says what it is.
    const cap = it.caption ? `<p class="cap">${esc(it.caption)}</p>` : `<p class="cap none">${esc(it.numbers ? 'No caption yet: ' + it.numbers.split('\n')[0] : it.alts?.length ? `No caption yet · ${it.alts.length} option${it.alts.length > 1 ? 's' : ''}` : 'No caption yet')}</p>`;
    c.innerHTML = `<div class="media" style="aspect-ratio:${ratio}">${media}<div class="stamp r">POST</div><div class="stamp l">SKIP</div><div class="stamp u">LATER</div></div>
      <div class="txt">${cap}
      <div class="meta">${it.edited ? '<span class="tag">Updated</span>' : ''}${it.deferred ? '<span class="tag">Later</span>' : ''}${thTag(it)}${qTag(it)}#${esc(it.num ?? '')} · ${esc(it.title || '')}${extra ? ' · <button class="mb" style="color:inherit;text-decoration:underline">details</button>' : ''} · <button class="tbtn mk">Make a thread</button></div>
      ${qSnip(it)}
      <div class="more">${extra}</div></div>`;
    const mk = c.querySelector('.mk') as HTMLElement | null; if (mk) mk.onclick = e => { e.stopPropagation(); makeThread(it); };
    const mb = c.querySelector('.mb') as HTMLElement | null; if (mb) mb.onclick = e => { e.stopPropagation(); c.querySelector('.more')!.classList.toggle('on'); };
    bindQuoteLinks(c);
    const v = c.querySelector('video'), s = c.querySelector('.snd') as HTMLElement | null;
    if (s && v) s.onclick = e => { e.stopPropagation(); v.muted = !v.muted; s.style.opacity = v.muted ? '1' : '.5'; };
    return c;
  }
  const batchCount = (it: Card) => it.batch ? ITEMS.filter(x => !x.thread && x.batch === it.batch).length : 0;
  // Safe X post link only — never render javascript: or non-X URLs as href.
  const safeQuoteHref = (it: Card) => it.quote ? quoteUrl(it.quote.url) : null;
  // A piece stays its own card when a thread uses it; the tag says so. When a quote URL is valid, the tag opens it on X.
  const qTag = (it: Card) => {
    if (!it.quote) return '';
    const label = `Quotes @${esc(it.quote.handle || 'post')}`;
    const href = safeQuoteHref(it);
    return href
      ? `<a class="tag qlink" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : `<span class="tag">${label}</span>`;
  };
  // Quoted tweet snippet under the meta row — readable context without crowding the media.
  const qSnip = (it: Card) => {
    const text = String(it.quote?.text || '').trim();
    if (!text) return '';
    const href = safeQuoteHref(it);
    const body = `<p class="qsnip">${esc(text)}</p>`;
    return href
      ? `<a class="qinfo" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${body}</a>`
      : body;
  };
  // Keep quote taps from starting a swipe or bubbling into other card handlers.
  const bindQuoteLinks = (root: ParentNode) => {
    $$('a.qlink, a.qinfo', root).forEach(a => {
      a.onclick = e => e.stopPropagation();
      a.onpointerdown = e => e.stopPropagation();
    });
  };
  const thTag = (it: Card) => !it.inThread || it.thread ? '' : `<span class="tag">${it.inThread === 'draft' ? 'In a thread' : ['posted', 'done'].includes(it.inThread) ? 'Thread posted' : ['queued', 'posting', 'scheduled', 'claimed'].includes(it.inThread) ? 'Thread posting' : 'In a thread'}</span>`;

  // ---------- grid view (desktop) ----------
  // Every card as a tile, with the same four actions on each. The actions reuse the one-card code: a tile's item is moved to
  // the front of the queue (pick) and put back if the sheet is cancelled (unpick). Clicking a tile's media opens that card big.
  const wide = matchMedia('(min-width: 900px)');
  const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { } } };
  let gridPref = store.get('feed.view') === 'grid', focusId: string | null = null, focusBack: { it: Card; k: number } | null = null, selBack: { it: Card; k: number } | null = null;
  const gridOn = () => wide.matches && gridPref && !focusId;
  function pick(it: Card) {
    const k = ITEMS.indexOf(it); if (k < idx) return false;
    selBack = k === idx ? null : { it, k };
    if (k !== idx) { ITEMS.splice(k, 1); ITEMS.splice(idx, 0, it); }
    return true;
  }
  function unpick() {
    const s = selBack; selBack = null;
    if (s && ITEMS[idx] === s.it) { ITEMS.splice(idx, 1); ITEMS.splice(Math.min(s.k, ITEMS.length), 0, s.it); }
  }
  function openBig(it: Card) {
    const k = ITEMS.indexOf(it); if (k < idx) return;
    ITEMS.splice(k, 1); ITEMS.splice(idx, 0, it); selBack = null; focusBack = { it, k }; focusId = it.id; render();
  }
  function exitBig() {
    if (!focusId) return;
    const f = focusBack; focusId = null; focusBack = null;
    if (f && ITEMS[idx] === f.it) { ITEMS.splice(idx, 1); ITEMS.splice(Math.min(f.k, ITEMS.length), 0, f.it); }
    render();
  }
  const tileKey = (it: Card) => [it.id, it.version ?? '', it.quote?.url || '', it.deferred ? 'L' : '', it.edited ? 'U' : '', it.inThread || '', it.thread ? 'T' + it.parts.length + ':' + (it.parts[0]?.text || '').length : (it.caption || '').length, it.thread ? 0 : batchCount(it)].join('|');
  let hoverTile: (HTMLElement & { _it?: Card }) | null = null;
  function tileEl(it: Card, key: string) {
    const t = document.createElement('div') as HTMLElement & { _it?: Card }; t.className = 'tile'; t.dataset.k = key;
    const m = it.thread ? it.parts.find((p: Card) => p.media) : it.media ? it : null;
    const media = !m ? `<div class="tx">Aa</div>` : m.kind === 'video'
      ? `<video src="${esc(m.media)}" ${m.thumb ? `poster="${esc(m.thumb)}" preload="none"` : 'preload="metadata"'} muted loop playsinline></video><i class="vid">Video</i>`
      : `<img src="${esc(m.media)}" alt="" loading="lazy">`;
    const cap = it.thread ? (it.parts[0]?.text || it.title) : (it.caption || it.numbers || it.title);
    const tags = (it.edited ? '<span class="tag">Updated</span>' : '') + (it.deferred ? '<span class="tag">Later</span>' : '') + (it.thread ? `<span class="tag">Thread · ${it.parts.length} posts</span>` : thTag(it) + qTag(it));
    t.innerHTML = `<button class="tmed" aria-label="Open this card">${media}</button>
      <div class="tbody"><p class="tcap" title="${esc(cap)}">${esc(cap)}</p><div class="meta">${tags}${it.thread ? esc(it.title) : `#${esc(it.num ?? '')} · ${esc(it.title || '')}`}</div>${qSnip(it)}</div>
      <div class="tacts">${!it.thread ? `<button class="tbtn mk">Make a thread</button>` : ''}
        <button class="act no" data-a="skip" aria-label="Skip" title="Skip (←)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        <button class="act lt" data-a="later" aria-label="Later" title="Send to back (↑)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg></button>
        <button class="act ed" data-a="edit" aria-label="Needs edits" title="Needs edits (↓)"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg></button>
        <button class="act go" data-a="post" aria-label="${it.thread ? 'Open thread' : 'Post'}" title="${it.thread ? 'Open thread' : 'Post'} (→)"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg></button></div>`;
    const v = t.querySelector('video');
    t.onmouseenter = () => { hoverTile = t; if (v) v.play().catch(() => { }); }; t.onmouseleave = () => { if (hoverTile === t) hoverTile = null; if (v) v.pause(); };
    (t.querySelector('.tmed') as HTMLElement).onclick = () => { if (!busy) openBig(t._it!); };
    const run: Record<string, () => void> = { skip, later, edit: openEdit, post: openPost };
    $$('[data-a]', t).forEach(b => b.onclick = () => { if (!busy && pick(t._it!)) run[b.dataset.a!](); });
    const mk = t.querySelector('.mk') as HTMLElement | null; if (mk) mk.onclick = () => makeThread(t._it!);
    bindQuoteLinks(t);
    return t;
  }
  function renderGrid() {
    $$('.card').forEach(c => c.remove()); current = null;
    const list = ITEMS.slice(idx), box = $('#grid');
    $('#n').textContent = list.length ? String(list.length) : '';
    $('#empty').style.display = list.length ? 'none' : 'flex';
    $('#hint').hidden = true;
    // keep tiles that didn't change (a hovered video keeps playing through a live update); add, drop and reorder the rest
    const have = new Map([...box.children].map(t => [(t as HTMLElement).dataset.k!, t as HTMLElement & { _it?: Card }]));
    let prev: Element | null = null;
    for (const it of list) {
      const key = tileKey(it); let t = have.get(key);
      if (t) have.delete(key); else t = tileEl(it, key);
      t._it = it; t.classList.remove('gone');
      const at: ChildNode | null = prev ? prev.nextSibling : box.firstChild; if (t !== at) box.insertBefore(t, at);
      prev = t;
    }
    have.forEach(t => t.remove());
  }
  function showView() {
    const g = gridOn();
    document.body.classList.toggle('grid', g);
    $('#bView').classList.toggle('on', wide.matches && gridPref); $('#bView').setAttribute('aria-pressed', String(wide.matches && gridPref));
    $('#bBack').classList.toggle('on', !!focusId && wide.matches && gridPref);
    if (!g) $('#grid').innerHTML = '';
    return g;
  }
  $('#bView').onclick = () => {
    if (midAction()) return;
    if (focusId) return exitBig();
    gridPref = !gridPref; store.set('feed.view', gridPref ? 'grid' : 'card'); selBack = null; render();
  };
  $('#bBack').onclick = () => { if (!midAction()) exitBig(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && focusId && !sheetOpen && !busy) exitBig(); }, { signal });
  // Desktop arrow-key hotkeys: up = send to back, left = skip, right = post, down = needs edits.
  // Card view acts on the front card; grid view acts on the hovered tile, else the first tile. Ignored while a sheet is open or typing.
  document.addEventListener('keydown', e => {
    const run = ({ ArrowUp: later, ArrowLeft: skip, ArrowRight: openPost, ArrowDown: openEdit } as Record<string, () => void>)[e.key];
    if (!run || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
    const a = document.activeElement as HTMLElement | null;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    if (midAction() || !ITEMS[idx]) return;
    e.preventDefault();
    if (gridOn()) { const it = (hoverTile && hoverTile.isConnected && hoverTile._it) || ITEMS[idx]; if (!pick(it)) return; }
    run();
  }, { signal });
  wide.addEventListener('change', () => { if (!midAction()) { if (!wide.matches) { focusId = null; focusBack = null; } selBack = null; render(); } }, { signal });

  function render() {
    if (showView()) return renderGrid();
    $$('.card').forEach(c => c.remove());
    const left = ITEMS.length - idx;
    $('#n').textContent = left ? String(left) : '';
    $('#empty').style.display = left ? 'none' : 'flex';
    $('#acts').style.visibility = left ? 'visible' : 'hidden';
    $('#hint').hidden = !left || store.get('feed.hint') === '1';
    current = null;
    if (!left) return;
    const next = ITEMS[idx + 1];
    if (next) { const b = cardEl(next); b.classList.add('back'); $('#stack').prepend(b); }
    current = cardEl(ITEMS[idx]); $('#stack').appendChild(current);
    const v = current.querySelector('video'); if (v) v.play().catch(() => { });
    attachDrag(current);
  }
  function advance(dir: number | 'up') {
    if (gridOn()) { // grid: the tile fades out, then the grid closes up
      const it = ITEMS[idx]; if (!it) return;
      const t = [...$('#grid').children].find(x => (x as any)._it === it); if (t) t.classList.add('gone');
      handled.set(it.id, Date.now()); selBack = null;
      busy = true; idx++; timers.push(window.setTimeout(() => { busy = false; render(); if (wantMerge) mergeFeed(); }, 190));
      return;
    }
    const c = current; if (!c) return;
    c.style.transform = dir === 'up' ? 'translateY(-115%)' : `translateX(${dir * 130}%) rotate(${dir * 18}deg)`; c.style.opacity = '0';
    store.set('feed.hint', '1');
    const it = ITEMS[idx]; if (it) handled.set(it.id, Date.now());
    // a card opened big from the grid goes back to the grid once it's dealt with
    busy = true; idx++; timers.push(window.setTimeout(() => { busy = false; focusId = null; focusBack = null; render(); if (wantMerge) mergeFeed(); }, 230));
  }
  function snapBack() { unpick(); if (!current) return; current.style.transform = ''; current.querySelectorAll<HTMLElement>('.stamp').forEach(s => s.style.opacity = '0'); }

  // ---------- swipe ----------
  function attachDrag(c: HTMLElement) {
    // horiz: true = left/right (skip/post), false = vertical; up = vertical drag that began on the media (Later). Text still scrolls.
    let x0 = 0, y0 = 0, dx = 0, dy = 0, on = false, horiz: boolean | null = null, up = false, inMedia = false, id = -1;
    const stamp = (s: string) => c.querySelector(s) as HTMLElement;
    c.addEventListener('pointerdown', e => {
      if ((e.target as Element).closest('button,a,.more')) return;
      // No mouse swiping on desktop: a click-drag is text selection; use the buttons or arrow keys. Touch and pen still swipe.
      if (e.pointerType === 'mouse') return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; dy = 0; on = true; horiz = null; up = false; id = e.pointerId; inMedia = !!(e.target as Element).closest('.media');
    });
    c.addEventListener('pointermove', e => {
      if (!on || e.pointerId !== id) return;
      const ddx = e.clientX - x0, ddy = e.clientY - y0;
      if (horiz === null && Math.hypot(ddx, ddy) > 8) {
        horiz = Math.abs(ddx) > Math.abs(ddy); up = !horiz && inMedia && ddy < 0;
        if (horiz || up) { try { c.setPointerCapture(id); } catch { } c.classList.add('drag'); }
      }
      if (up) {
        dy = Math.min(0, ddy);
        c.style.transform = `translateY(${dy}px)`;
        stamp('.stamp.u').style.opacity = String(Math.max(0, Math.min(1, -dy / 80)));
        return;
      }
      if (!horiz) return;
      dx = ddx;
      c.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
      stamp('.stamp.r').style.opacity = String(Math.max(0, Math.min(1, dx / 70)));
      stamp('.stamp.l').style.opacity = String(Math.max(0, Math.min(1, -dx / 70)));
    });
    const end = () => {
      if (!on) return; on = false; c.classList.remove('drag');
      if (up) { if (dy < -80) later(); else snapBack(); return; }
      if (!horiz) return;
      if (dx > 70) openPost(); else if (dx < -70) skip(); else snapBack();
    };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }

  // ---------- rejection reason (optional, non-blocking after skip) ----------
  let rejectFor: Card | null = null, rejectReturnToSkip = false;
  function hideRejectBar() {
    const bar = $('#rejectBar'); if (bar) bar.hidden = true;
    rejectFor = null; $('#rbTxt').value = '';
  }
  function showRejectBar(it: Card) {
    rejectFor = it; rejectReturnToSkip = false;
    $('#rbTxt').value = '';
    const bar = $('#rejectBar'); if (bar) bar.hidden = false;
    // Don't steal focus while swiping continues — tap the field when ready.
  }
  function dismissRejectSheet() {
    closeSheet(true); rejectFor = null;
    if (rejectReturnToSkip) { rejectReturnToSkip = false; openSheet('#shSkip'); drawSkipped(); }
  }
  function openRejectSheet(it: Card) {
    rejectFor = it;
    rejectReturnToSkip = sheetOpen === '#shSkip';
    hideRejectBar();
    if (sheetOpen === '#shSkip') { $('#shSkip').classList.remove('on'); sheetOpen = null; $('#scrim').classList.remove('on'); }
    $('#rejTxt').value = it.rejection?.reason || '';
    const title = $('#rejTitle');
    if (title.firstChild) title.firstChild.textContent = it.rejection?.reason ? 'Edit reason' : 'Why skip?';
    openSheet('#shReject');
    setTimeout(() => $('#rejTxt').focus(), 50);
  }
  async function saveRejectReason(fromBar: boolean) {
    const it = rejectFor; if (!it) return;
    const txt = (fromBar ? $('#rbTxt') : $('#rejTxt')).value.trim();
    if (!txt) { if (fromBar) hideRejectBar(); else dismissRejectSheet(); return; }
    const saveBtn = $(fromBar ? '#rbSave' : '#rejSave');
    saveBtn.disabled = true;
    try {
      const r = await api('/api/rejection', { itemId: it.id, reason: txt });
      it.rejection = r.rejection;
      const row = SKIPPED.find(x => x.id === it.id); if (row) row.rejection = r.rejection;
      if (fromBar) hideRejectBar(); else dismissRejectSheet();
      toast('Reason saved');
    } catch (e) { toast((e as Error).message); }
    finally { saveBtn.disabled = false; }
  }
  $('#rbSkip').onclick = () => hideRejectBar();
  $('#rbX').onclick = () => hideRejectBar();
  $('#rbSave').onclick = () => saveRejectReason(true);
  $('#rejSkip').onclick = () => dismissRejectSheet();
  $('#rejClose').onclick = () => dismissRejectSheet();
  $('#rejSave').onclick = () => saveRejectReason(false);

  // ---------- actions ----------
  async function skip() {
    const it = ITEMS[idx]; if (!it) return;
    advance(-1);
    if (it.thread) {
      try { await api('/api/thread', { id: it.threadId, action: 'skip' }); toast(`Skipped ${it.parts.length} posts`, async () => { try { await api('/api/thread', { id: it.threadId, action: 'undoskip' }); handled.delete(it.id); ITEMS.splice(idx, 0, it); render(); } catch (e) { toast((e as Error).message); } }); }
      catch (e) { toast((e as Error).message); }
      return;
    }
    try {
      await api('/api/decide', { id: it.id, action: 'pass' });
      toast('Skipped', () => { hideRejectBar(); undoTo(it); });
      showRejectBar(it);
    }
    catch (e) { toast((e as Error).message); }
  }
  // Undo a post until it is handed to X: stops it and reopens the post sheet with the text as it was.
  async function undoPost(it: Card, caption: string) {
    try {
      await api('/api/decide', { id: it.id, action: 'undo' }); handled.delete(it.id); it.deferred = null; it.caption = caption;
      ITEMS.splice(idx, 0, it); render(); openPost(); toast('Stopped. Back to your draft'); refreshDot();
    } catch (e) { toast((e as Error).message); }
  }
  async function undoThreadPost(t: Card) {
    try {
      const r = await api('/api/thread', { id: t.threadId, action: 'undopost' });
      if (r.stopped) { toast(`Stopped: ${r.up} of ${r.of} posts are up. Retry in Activity finishes the rest.`, null, 6000); refreshDot(); return; }
      handled.delete(t.id); t.parts.forEach((p: Card) => p.itemId && handled.delete(p.itemId));
      await load(); const c = ITEMS.find(x => x.threadId === t.threadId); if (c) openThread(c);
      toast('Stopped. Back to your draft'); refreshDot();
    } catch (e) { toast((e as Error).message); }
  }
  async function undoTo(it: Card) {
    try {
      if (rejectFor?.id === it.id) hideRejectBar();
      await api('/api/decide', { id: it.id, action: 'undo' });
      handled.delete(it.id); it.deferred = null; it.rejection = null; ITEMS.splice(idx, 0, it); render();
    }
    catch (e) { toast((e as Error).message); }
  }
  // Later: card goes to the back of the queue without a decision (saved on the server, so the order holds across reloads and devices)
  async function later() {
    const it = ITEMS[idx]; if (!it) return;
    if (ITEMS.length - idx < 2) { snapBack(); toast('Nothing else in the queue'); return; }
    const prev = it.deferred;
    advance('up'); idx--; ITEMS.splice(idx, 1); ITEMS.push(it); // advance() stepped past it; instead move it to the end
    handled.delete(it.id);
    try {
      const r = it.thread ? await api('/api/thread', { id: it.threadId, action: 'defer' }) : await api('/api/defer', { id: it.id });
      it.deferred = r.deferred; if (gridOn() && !busy) render(); // grid: show the Later tag on the moved tile
      toast('Moved to the back', () => undoLater(it, prev));
    } catch (e) { toast((e as Error).message); }
  }
  async function undoLater(it: Card, prev: string | null) {
    const k = ITEMS.indexOf(it, idx); if (k < 0) return;
    try {
      if (it.thread) await api('/api/thread', { id: it.threadId, action: 'defer', undo: true, prev }); else await api('/api/defer', { id: it.id, undo: true, prev });
      it.deferred = prev || null; ITEMS.splice(k, 1); ITEMS.splice(idx, 0, it); render();
    } catch (e) { toast((e as Error).message); }
  }

  // ---------- skipped ----------
  let SKIPPED: Card[] = [], skipTotal = 0;
  async function openSkipped(more?: boolean) {
    if (!more) { closeSheet(); SKIPPED = []; openSheet('#shSkip'); $('#skipList').innerHTML = '<div class="sec">Loading…</div>'; }
    try {
      const d = await api('/api/skipped?offset=' + SKIPPED.length);
      SKIPPED.push(...d.items); skipTotal = d.total; drawSkipped();
    } catch (e) { $('#skipList').innerHTML = `<div class="sec">${esc((e as Error).message)}</div>`; }
  }
  function drawSkipped() {
    const rows = SKIPPED.map((it, i) => {
      const rej = it.rejection;
      const rejBlock = rej
        ? `<div class="rej"><span class="rst ${esc(rej.status)}">${esc(rej.status)}</span>${esc(rej.reason)}</div>${rej.status === 'settled' && rej.settlementNote ? `<div class="sn">${esc(rej.settlementNote)}</div>` : ''}`
        : (!it.restored ? '<div class="s">No reason yet</div>' : '');
      return `<div class="row">${it.thumb ? `<img src="${esc(it.thumb)}" alt="">` : '<div class="ic">#</div>'}<div class="b"><div class="t">${esc(it.caption || it.title)}</div>
      <div class="s">#${esc(it.num ?? '')} · ${it.restored ? 'Back in the feed' : 'skipped ' + ago(it.skippedAt)}</div>${rejBlock}</div>
      <div class="acts">${it.restored ? '' : `<button class="a" data-r="${i}">${rej ? 'Edit reason' : 'Add reason'}</button>`}<button class="a" data-i="${i}"${it.restored ? ' disabled' : ''}>${it.restored ? 'Restored' : 'Restore'}</button></div></div>`;
    }).join('');
    $('#skipList').innerHTML = SKIPPED.length ? `<div class="sec">${skipTotal} skipped · newest first</div>` + rows + (SKIPPED.length < skipTotal ? '<button class="pill more2" id="skipMore">Show more</button>' : '') : '<div class="sec">Nothing skipped</div>';
    $$('#skipList button[data-i]').forEach(b => b.onclick = () => restore(SKIPPED[+b.dataset.i!], b));
    $$('#skipList button[data-r]').forEach(b => b.onclick = () => openRejectSheet(SKIPPED[+b.dataset.r!]));
    const m = $('#skipMore'); if (m) m.onclick = () => { m.disabled = true; openSkipped(true); };
  }
  async function restore(it: Card, btn: El) {
    if (!it || it.restored) return;
    btn.disabled = true;
    try {
      const r = await api('/api/restore', { id: it.id });
      it.restored = true; drawSkipped();
      // shows up as the current card right away
      const back = { ...it, ...(r.item || {}), deferred: null }; ITEMS = ITEMS.filter(x => x.id !== back.id); ITEMS.splice(idx, 0, back); render();
      toast(`#${it.num ?? ''} is back in the feed`);
    } catch (e) { btn.disabled = false; toast((e as Error).message); }
  }
  function openSheet(id: string) {
    $('#toast').classList.remove('on'); clearTimeout(toastTimer);
    if (id !== '#shReject') hideRejectBar();
    sheetOpen = id; $('#scrim').classList.add('on'); $(id).classList.add('on');
  }
  function closeSheet(keepCard?: boolean) {
    if (!sheetOpen) return;
    $(sheetOpen).classList.remove('on'); $('#scrim').classList.remove('on'); sheetOpen = null;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!keepCard) snapBack();
    if (wantMerge) timers.push(window.setTimeout(mergeFeed, 300));
  }
  $('#scrim').onclick = () => closeSheet();
  $$('[data-close]').forEach(b => b.onclick = () => closeSheet());

  // ---------- when: Schedule (next hot-hours slot), Pick time, Now ----------
  function nextHourLocal() { const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`; }
  let SLOT: string | null = null, slotAt = 0;
  async function fetchSlot(force?: boolean) {
    if (!force && SLOT && Date.now() - slotAt < 30000) return SLOT;
    try { const d = await api('/api/next-slot'); SLOT = d.at; slotAt = Date.now(); if (d.schedule) { SCHED = d.schedule; TZ = d.schedule.timeZone || TZ; } } catch { SLOT = null; }
    return SLOT;
  }
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const city = () => (TZ.split('/').pop() || TZ).replace(/_/g, ' ');
  const windowText = () => `${hhmm(SCHED.windowStart ?? 900)}–${hhmm(SCHED.windowEnd ?? 1140)} ${city()}`;
  const spacingText = () => `hot hours ${windowText()}, ${fmtMin(SCHED.spacingMin || SPACING)} apart`;
  function slotLine(box: El, w: string, atInput: El) {
    box.classList.remove('warn');
    if (w === 'auto') box.innerHTML = SLOT ? `Next free slot: <b>${esc(fmtTime(SLOT))}</b> · ${esc(spacingText())}` : 'Finding the next slot…';
    else if (w === 'now') box.textContent = `Goes out in ${SCHED.holdSeconds ?? 30} s, outside the hot-hours plan. Undo until then.`;
    else {
      const v = atInput.value ? new Date(atInput.value) : null;
      if (!v || isNaN(+v)) { box.textContent = ''; return; }
      const [h, mm] = v.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
      const m = h * 60 + mm, inside = m >= (SCHED.windowStart ?? 900) && m <= (SCHED.windowEnd ?? 1140);
      box.textContent = inside ? `Inside hot hours (${windowText()})` : `Outside hot hours (${windowText()}): ${fmtTime(v.toISOString())} ${city()} time`;
      if (!inside) box.classList.add('warn');
    }
  }
  function setWhen(w: typeof when) {
    when = w; $$('#pWhen button').forEach(b => b.classList.toggle('on', b.dataset.w === w));
    $('#pAt').hidden = w !== 'at'; if (w === 'at' && !$('#pAt').value) $('#pAt').value = nextHourLocal();
    if (w === 'auto') fetchSlot().then(() => { slotLine($('#pSlot'), when, $('#pAt')); updPostBtn(); });
    slotLine($('#pSlot'), w, $('#pAt'));
    updPostBtn();
  }
  function updPostBtn() {
    const v = $('#pCap').value.trim(), n = xLength(v);
    $('#pCount').textContent = `${n} / ${CAP_MAX}`; $('#pCount').classList.toggle('over', n > CAP_MAX);
    const qv = $('#pQuote').value.trim(), qok = !qv || !!quoteUrl(qv);
    $('#pGo').disabled = !v || n > CAP_MAX || !qok || (when === 'at' && !$('#pAt').value) || (when === 'auto' && !SLOT);
    const q = qv && qok ? 'quote post' : 'post';
    $('#pGo').textContent = when === 'at' && $('#pAt').value ? `Schedule ${q} for ${fmtTime(new Date($('#pAt').value).toISOString())}`
      : when === 'auto' ? (SLOT ? `Schedule ${q} for ${fmtTime(SLOT)}` : 'Schedule') : (q === 'quote post' ? 'Quote post now' : 'Post now');
  }
  $$('#pWhen button').forEach(b => b.onclick = () => setWhen(b.dataset.w as typeof when));
  // Caption options: a tap fills the box while it holds untouched text; once you have typed, a tap adds the option at the end.
  let capTyped = false;
  $('#pCap').oninput = () => { capTyped = true; updPostBtn(); };
  $('#pAt').oninput = () => { slotLine($('#pSlot'), when, $('#pAt')); updPostBtn(); };
  function useOption(box: El, text: string, typed: boolean) {
    const cur = box.value.trim();
    box.value = !cur || !typed ? text : cur + '\n\n' + text;
    box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length);
  }
  // Quote posts: a piece can carry the X post it answers. The link is editable; the preview shows only for the link the agent supplied.
  function drawQuote(it: Card) {
    const v = $('#pQuote').value.trim(), q = it && it.quote, p = $('#pQPrev');
    $('#pQuote').classList.toggle('bad', !!v && !quoteUrl(v));
    const href = quoteUrl(v) || (q ? quoteUrl(q.url) : null);
    if (q && v && (v.startsWith(q.url) || (href && quoteUrl(q.url) === href))) {
      p.hidden = false;
      const who = `<b>${esc(q.name || '')}</b> <span>@${esc(q.handle || '')}</span>`;
      const head = href
        ? `<a class="qhead" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${who}</a>`
        : who;
      const open = href
        ? `<a class="qopen" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open on X</a>`
        : '';
      p.innerHTML = `${head}<p>${esc(q.text || '')}</p>${open}`;
    } else { p.hidden = true; p.innerHTML = ''; }
    updPostBtn();
  }
  $('#pQuote').oninput = () => drawQuote(ITEMS[idx]);
  let postKey = '';
  function openPost() {
    const it = ITEMS[idx]; if (!it) return;
    if (it.thread) { snapBack(); return openThread(it); }
    if (current) current.style.transform = 'translateX(60px) rotate(3deg)';
    $('#pCap').value = it.caption || ''; capTyped = false; postKey = newKey();
    const opts = [...new Set<string>((it.alts || []).filter((a: string) => a && a !== it.caption))];
    $('#pChips').innerHTML = opts.map((o, i) => `<button class="chip" data-i="${i}">${esc(o)}</button>`).join('');
    $('#pChipHint').hidden = !opts.length;
    $$('#pChips .chip').forEach(b => b.onclick = () => { useOption($('#pCap'), opts[+b.dataset.i!], capTyped); b.classList.add('used'); updPostBtn(); });
    const notes = [it.numbers && esc(it.numbers), it.source && `Source: ${esc(it.source)}`].filter(Boolean).join('\n');
    $('#pNotes').hidden = !notes; $('#pNotes').innerHTML = notes ? `<span>Notes</span>${notes}` : '';
    $('#pQuote').value = it.quote?.url || ''; drawQuote(it);
    setWhen('auto'); openSheet('#shPost');
    if (!it.caption) timers.push(window.setTimeout(() => $('#pCap').focus({ preventScroll: true }), 320));
  }
  $('#pGo').onclick = async () => {
    const it = ITEMS[idx]; if (!it) return;
    const caption = $('#pCap').value.trim(), scheduleAt = when === 'at' ? new Date($('#pAt').value).toISOString() : null;
    $('#pGo').disabled = true;
    try {
      const r = await api('/api/decide', { id: it.id, action: 'post', caption, when, scheduleAt, key: postKey, quoteUrl: $('#pQuote').value.trim() || null });
      closeSheet(true); advance(1); SLOT = null;
      if (r.when === 'now') toast(`Posting in ${Math.max(1, Math.round((+new Date(r.runAt) - Date.now()) / 1000))} s`, () => undoPost(it, caption), 90000);
      else toast('Scheduled ' + fmtTime(r.runAt), () => undoPost(it, caption), 8000);
      refreshDot();
    } catch (e) { toast((e as Error).message); updPostBtn(); }
  };

  // ---------- reference images: straight from the phone to Vercel Blob ----------
  type Ref = { key: string | null; url: string; busy: boolean };
  const REFS: Record<'e' | 'b', Ref[]> = { e: [], b: [] };
  // phone photos are big: scale to 2400 px on the long side as JPEG before upload; small files and GIFs go as is
  async function shrink(f: File): Promise<Blob> {
    if (f.type === 'image/gif' || (f.size < 1.5e6 && /^image\/(jpeg|png|webp)$/.test(f.type))) return f;
    try {
      const bmp = await createImageBitmap(f), s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise(res => c.toBlob(b => res(b || f), 'image/jpeg', 0.9));
    } catch { return f; }
  }
  const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic' };
  async function uploadRef(pre: 'e' | 'b', f: File) {
    const r: Ref = { key: null, url: URL.createObjectURL(f), busy: true }; REFS[pre].push(r); drawRefs(pre);
    try {
      const blob = await shrink(f), type = blob.type || f.type || 'image/jpeg', ext = EXT[type];
      if (!ext) throw new Error('images only (jpeg, png, webp, gif, heic)');
      const pathname = `refs/${new Date().toISOString().slice(0, 10)}/${newKey()}.${ext}`;
      const res = await upload(pathname, blob, { access: BLOB_ACCESS, handleUploadUrl: '/api/upload', contentType: type });
      r.key = res.pathname; r.busy = false;
    } catch (e) { REFS[pre] = REFS[pre].filter(x => x !== r); toast((e as Error).message || 'Upload failed'); }
    drawRefs(pre);
  }
  function drawRefs(pre: 'e' | 'b') {
    const box = $('#' + pre + 'Refs'), list = REFS[pre];
    box.innerHTML = list.map((r, i) => `<div class="ref${r.busy ? ' busy' : ''}"><img src="${esc(r.url)}" alt=""><button class="rm" data-i="${i}" aria-label="Remove">×</button></div>`).join('') +
      (list.length < 8 ? `<label class="addref"><input type="file" accept="image/*" multiple><span><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>Image</span></label>` : '');
    $$('.rm', box).forEach(b => b.onclick = () => { list.splice(+b.dataset.i!, 1); drawRefs(pre); });
    const inp = box.querySelector('input') as El | null; if (inp) inp.onchange = () => { [...(inp.files || [])].slice(0, 8 - list.length).forEach(f => uploadRef(pre, f)); };
    $(pre === 'e' ? '#eGo' : '#bGo').disabled = list.some(r => r.busy);
  }
  const refKeys = (pre: 'e' | 'b') => REFS[pre].filter(r => r.key).map(r => r.key);
  function resetRefs(pre: 'e' | 'b') { REFS[pre] = []; drawRefs(pre); }

  let editThread: Card | null = null;
  function openEdit() {
    if (!ITEMS[idx]) return; editThread = null; $('#eTxt').placeholder = ITEMS[idx].thread ? 'What should change across the thread?' : 'e.g. make it a before/after diagram, shorter title, light background'; $('#eTxt').value = ''; resetRefs('e'); openSheet('#shEdit'); timers.push(window.setTimeout(() => $('#eTxt').focus({ preventScroll: true }), 320));
  }
  $('#eGo').onclick = async () => {
    const it = ITEMS[idx], note = $('#eTxt').value.trim(), images = refKeys('e'); if (!it || (!note && !images.length)) return;
    $('#eGo').disabled = true;
    try {
      if (editThread || it.thread) { const t = editThread || it; await api('/api/thread', { id: t.threadId, action: 'edit', note, images }); editThread = null; closeSheet(true); snapBack(); toast('Sent to your agent. The thread stays here.'); refreshDot(); resetRefs('e'); }
      else { await api('/api/decide', { id: it.id, action: 'edit', note, images }); closeSheet(true); advance(1); toast('Sent to your agent', () => undoTo(it)); refreshDot(); resetRefs('e'); }
    } catch (e) { toast((e as Error).message); }
    $('#eGo').disabled = false;
  };
  function openBatch() { closeSheet(); $('#bTxt').value = ''; resetRefs('b'); $('#bN').textContent = String(batchN); openSheet('#shBatch'); }
  $('#bMinus').onclick = () => { batchN = Math.max(1, batchN - (batchN > 10 ? 5 : 1)); $('#bN').textContent = String(batchN); };
  $('#bPlus').onclick = () => { batchN = Math.min(40, batchN + (batchN >= 10 ? 5 : 1)); $('#bN').textContent = String(batchN); };
  $('#bGo').onclick = async () => {
    $('#bGo').disabled = true;
    try { await api('/api/batch', { text: $('#bTxt').value.trim(), count: batchN, images: refKeys('b') }); closeSheet(); toast('Batch requested'); refreshDot(); resetRefs('b'); }
    catch (e) { toast((e as Error).message); }
    $('#bGo').disabled = false;
  };
  $('#fNo').onclick = skip; $('#fEd').onclick = openEdit; $('#fGo').onclick = openPost; $('#fLater').onclick = later;
  $('#bSkipped').onclick = () => openSkipped(); $('#bSkipped2').onclick = () => openSkipped();
  $('#bBatch').onclick = openBatch; $('#bBatch2').onclick = openBatch;

  // ---------- threads ----------
  // One screen for the whole thread: every post's media and text, in order. Text saves as you type; order changes save at once.
  let TH: Card | null = null, tDirty = false, tSaveT = 0, tWhenV = 'auto' as 'auto' | 'at' | 'now', tSaving: Promise<unknown> | null = null;
  const tAuto = (ta: HTMLElement) => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
  function openThread(it: Card) {
    closeSheet(true);
    TH = { threadId: it.threadId, id: it.id, title: it.title, parts: it.parts.map((p: Card) => ({ ...p })), card: it }; tDirty = false;
    $('#tTitle').value = TH.title; $('#tSaved').textContent = ''; $('#tAt').value = ''; setTWhen('auto');
    openSheet('#shThread'); drawThread();
  }
  function drawThread() {
    if (!TH) return;
    const th = TH, box = $('#tParts'), n = th.parts.length;
    box.querySelectorAll('video').forEach(v => v.pause());
    box.innerHTML = th.parts.map((p: Card, i: number) => {
      const r = p.aspect ? 1 / p.aspect : 1;
      const m = !p.media ? '' : p.kind === 'video'
        ? `<div class="tm" data-i="${i}" style="aspect-ratio:${r}"><video src="${esc(p.media)}" poster="${esc(p.thumb || '')}" muted loop playsinline preload="none"></video><div class="play"><svg viewBox="0 0 24 24"><path d="M8 5l12 7-12 7z"/></svg></div></div>`
        : `<div class="tm" style="aspect-ratio:${r}"><img src="${esc(p.media)}" alt="" loading="lazy"></div>`;
      const alts = [...new Set<string>((p.alts || []).filter((a: string) => a && a !== p.text))];
      return `<div class="tp"><div class="tn">${i + 1}</div><div class="tb"><div class="tr">${m}
        <textarea data-i="${i}" rows="2" autocapitalize="sentences" spellcheck="true" placeholder="${p.media ? 'Text for this post' : 'Text post'}">${esc(p.text)}</textarea></div>
        ${alts.length ? `<div class="tchips">${alts.map((a, k) => `<button class="chip" data-i="${i}" data-k="${k}">${esc(a)}</button>`).join('')}</div>` : ''}
        <div class="tf"><span class="nm" data-c="${i}"></span>
          <button data-up="${i}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button><button data-dn="${i}" aria-label="Move down"${i === n - 1 ? ' disabled' : ''}>↓</button><button data-rm="${i}" aria-label="Remove from thread"${n < 2 ? ' disabled' : ''}>×</button></div>
      </div></div>`;
    }).join('') + `<div class="tadd"><button id="tAddText">+ Text post</button><button id="tAddPiece">+ Piece</button></div>
      <div class="tlinks"><button id="tAsk">Ask your agent to change it</button><button id="tSplit">Delete thread</button></div>`;
    const typed = new Set<number>();
    $$('textarea', box).forEach(ta => { tAuto(ta); ta.oninput = () => { const i = +ta.dataset.i!; th.parts[i].text = ta.value; typed.add(i); tAuto(ta); tCount(i); tTouch(); }; });
    th.parts.forEach((_: Card, i: number) => tCount(i));
    $$('.tm[data-i]', box).forEach(d => d.onclick = () => { const v = d.querySelector('video')!; if (v.paused) { box.querySelectorAll('video').forEach(o => { if (o !== v) { o.pause(); (o.parentNode as HTMLElement).classList.remove('on'); } }); v.play().catch(() => { }); d.classList.add('on'); } else { v.pause(); d.classList.remove('on'); } $$('textarea', box).forEach(tAuto); });
    $$('.tchips .chip', box).forEach(b => b.onclick = () => {
      const i = +b.dataset.i!, ta = box.querySelector(`textarea[data-i="${i}"]`) as El;
      useOption(ta, b.textContent || '', typed.has(i)); th.parts[i].text = ta.value; tAuto(ta); tCount(i); tTouch();
    });
    $$('[data-up]', box).forEach(b => b.onclick = () => tMove(+b.dataset.up!, -1));
    $$('[data-dn]', box).forEach(b => b.onclick = () => tMove(+b.dataset.dn!, 1));
    $$('[data-rm]', box).forEach(b => b.onclick = () => { const p = th.parts[+b.dataset.rm!]; th.parts.splice(+b.dataset.rm!, 1); tTouch(true); drawThread(); toast(p.num != null ? `#${p.num} is back in the feed` : 'Removed'); });
    $('#tAddText').onclick = () => { th.parts.push({ itemId: null, text: '' }); drawThread(); const t = $$('textarea', box); t[t.length - 1].focus(); };
    $('#tAddPiece').onclick = openPick;
    $('#tAsk').onclick = () => { editThread = th.card; flushThread(); $('#shThread').classList.remove('on'); sheetOpen = null; $('#eTxt').placeholder = 'What should change across the thread?'; $('#eTxt').value = ''; resetRefs('e'); openSheet('#shEdit'); timers.push(window.setTimeout(() => $('#eTxt').focus({ preventScroll: true }), 320)); };
    $('#tSplit').onclick = async () => { const t = th; try { await flushThread(); await api('/api/thread', { id: t.threadId, action: 'split' }); TH = null; closeSheet(true); toast('Thread deleted. The pieces are still in your feed'); load(); } catch (e) { toast((e as Error).message); } };
    updTGo();
  }
  function tCount(i: number) {
    const el = $(`[data-c="${i}"]`); if (!el || !TH) return; const p = TH.parts[i], n = xLength((p.text || '').trim());
    el.innerHTML = `${p.num != null ? '#' + esc(p.num) : 'Text'} · <span class="${n > CAP_MAX ? 'over' : ''}">${n} / ${CAP_MAX}</span>`;
    updTGo();
  }
  function tMove(i: number, d: number) { const [p] = TH!.parts.splice(i, 1); TH!.parts.splice(i + d, 0, p); tTouch(true); drawThread(); }
  function tPayload() { return TH!.parts.map((p: Card) => ({ itemId: p.itemId, text: p.text || '' })); }
  function tTouch(now?: boolean) { tDirty = true; $('#tSaved').textContent = 'Saving…'; clearTimeout(tSaveT); tSaveT = window.setTimeout(flushThread, now ? 0 : 700); }
  async function flushThread() {
    clearTimeout(tSaveT); if (!TH || !tDirty) return tSaving;
    tDirty = false; const t = TH, parts = tPayload(), title = $('#tTitle').value.trim() || t.title;
    tSaving = api('/api/thread', { id: t.threadId, action: 'save', parts, title }).then(r => { if (TH === t && !tDirty) $('#tSaved').textContent = 'Saved'; t.card.title = title; t.card.parts = t.parts.map((p: Card) => ({ ...p })); return r; }).catch(e => { tDirty = true; if (TH === t) $('#tSaved').textContent = 'Not saved'; toast(e.message); throw e; });
    return tSaving;
  }
  function setTWhen(w: typeof when) {
    tWhenV = w; $$('#tWhen button').forEach(b => b.classList.toggle('on', b.dataset.w === w));
    $('#tAt').hidden = w !== 'at'; if (w === 'at' && !$('#tAt').value) $('#tAt').value = nextHourLocal();
    if (w === 'auto') fetchSlot().then(() => { slotLine($('#tSlot'), tWhenV, $('#tAt')); updTGo(); });
    slotLine($('#tSlot'), w, $('#tAt'));
    if (TH) updTGo();
  }
  function updTGo() {
    if (!TH) return; const n = TH.parts.length, bad = TH.parts.some((p: Card) => xLength(p.text || '') > CAP_MAX || (!p.itemId && !(p.text || '').trim())) || !(TH.parts[0]?.text || '').trim();
    $('#tGo').disabled = !n || bad || (tWhenV === 'at' && !$('#tAt').value) || (tWhenV === 'auto' && !SLOT);
    $('#tGo').textContent = tWhenV === 'at' && $('#tAt').value ? `Schedule ${n} posts for ${fmtTime(new Date($('#tAt').value).toISOString())}`
      : tWhenV === 'auto' ? (SLOT ? `Schedule ${n} posts for ${fmtTime(SLOT)}` : 'Schedule') : `Post thread now (${n})`;
  }
  $$('#tWhen button').forEach(b => b.onclick = () => setTWhen(b.dataset.w as typeof when));
  $('#tAt').oninput = () => { slotLine($('#tSlot'), tWhenV, $('#tAt')); updTGo(); }; $('#tTitle').oninput = () => tTouch();
  $('#tClose').onclick = async () => { const t = TH; try { await flushThread(); } catch { } TH = null; $('#tParts').innerHTML = ''; closeSheet(true); snapBack(); if (t) { const k = ITEMS.findIndex(x => x.id === t.id); if (k === idx) render(); } if (wantMerge) mergeFeed(); };
  $('#tGo').onclick = async () => {
    const t = TH; if (!t) return; $('#tGo').disabled = true;
    const scheduleAt = tWhenV === 'at' ? new Date($('#tAt').value).toISOString() : null;
    try {
      clearTimeout(tSaveT); await tSaving?.catch(() => { }); tDirty = false;
      const r = await api('/api/thread', { id: t.threadId, action: 'post', parts: tPayload(), title: $('#tTitle').value.trim() || t.title, when: tWhenV, scheduleAt });
      const k = ITEMS.findIndex(x => x.id === t.id); if (k >= 0) { handled.set(t.id, Date.now()); ITEMS.splice(k, 1); if (k < idx) idx--; }
      t.parts.forEach((p: Card) => p.itemId && handled.set(p.itemId, Date.now()));
      TH = null; $('#tParts').innerHTML = ''; closeSheet(true); render(); SLOT = null;
      if (r.when === 'now') toast(`Posting ${t.parts.length} posts in ${Math.max(1, Math.round((+new Date(r.runAt) - Date.now()) / 1000))} s`, () => undoThreadPost(t), 90000);
      else toast('Scheduled ' + fmtTime(r.runAt), () => undoThreadPost(t), 8000);
      refreshDot();
    } catch (e) { toast((e as Error).message); updTGo(); }
  };
  async function openPick() {
    try { await flushThread(); } catch { return; }
    let fresh: Card[] = []; try { fresh = (await api('/api/feed')).items; } catch (e) { return toast((e as Error).message); }
    const have = new Set(TH!.parts.map((p: Card) => p.itemId)), list = fresh.filter(x => !x.thread && !have.has(x.id));
    $('#pickList').innerHTML = list.length ? list.map((it, i) => `<div class="row">${it.thumb ? `<img src="${esc(it.thumb)}" alt="">` : '<div class="ic">#</div>'}<div class="b"><div class="t">${esc(it.caption || it.title)}</div><div class="s">#${esc(it.num ?? '')}</div></div><button class="a" data-i="${i}">Add</button></div>`).join('') : '<div class="sec">No other cards in the feed</div>';
    $$('#pickList button[data-i]').forEach(b => b.onclick = () => {
      const it = list[+b.dataset.i!]; TH!.parts.push({ itemId: it.id, text: it.caption || '', num: it.num, kind: it.kind, aspect: it.aspect, media: it.media, thumb: it.thumb, alts: it.alts });
      $('#shPick').classList.remove('on'); tTouch(true); drawThread();
    });
    $('#shPick').classList.add('on');
  }
  $('#pickClose').onclick = () => $('#shPick').classList.remove('on');
  // Make a thread from the pieces you tick: this card is ticked, its batch-mates are listed first, then the rest of the feed.
  let MK: { list: Card[]; on: Set<string> } | null = null;
  async function makeThread(it: Card) {
    let fresh = ITEMS; try { fresh = (await api('/api/feed')).items; } catch { }
    const pool = fresh.filter(x => !x.thread), same = pool.filter(x => x.id !== it.id && it.batch && x.batch === it.batch), rest = pool.filter(x => x.id !== it.id && !(it.batch && x.batch === it.batch));
    const list = [it, ...same.sort((a, b) => (a.num ?? 0) - (b.num ?? 0)), ...rest];
    MK = { list, on: new Set([it.id]) };
    $('#makeList').innerHTML = list.map((x, i) => `<label class="row mkrow">${x.thumb ? `<img src="${esc(x.thumb)}" alt="">` : '<div class="ic">#</div>'}<div class="b"><div class="t">${esc(x.caption || x.title)}</div><div class="s">#${esc(x.num ?? '')}${i && x.batch && x.batch === it.batch ? ' · same batch' : ''}</div></div><input type="checkbox" data-i="${i}"${i === 0 ? ' checked' : ''}></label>`).join('');
    $$('#makeList input[data-i]').forEach(c => c.onchange = () => { const x = MK!.list[+c.dataset.i!]; c.checked ? MK!.on.add(x.id) : MK!.on.delete(x.id); updMake(); });
    updMake(); openSheet('#shMake');
  }
  function updMake() { const n = MK ? MK.on.size : 0; $('#makeGo').textContent = n ? `Make thread (${n})` : 'Pick a piece'; $('#makeGo').disabled = !n; }
  $('#makeClose').onclick = () => closeSheet();
  $('#makeGo').onclick = async () => {
    if (!MK || !MK.on.size) return;
    const ids = MK.list.filter(x => MK!.on.has(x.id)).map(x => x.id); $('#makeGo').disabled = true;
    try { const r = await api('/api/thread', { action: 'make', itemIds: ids, itemId: ids[0] }); closeSheet(); await load(); openThread(r.thread); }
    catch (e) { toast((e as Error).message); updMake(); }
  };

  // ---------- activity ----------
  const LABEL: Record<string, Record<string, string>> = {
    thread: { queued: 'Posting soon', scheduled: 'Scheduled', claimed: 'Posting…', posting: 'Posting…', posted: 'Posted', done: 'Posted', failed: 'Failed' },
    post: { queued: 'Posting soon', scheduled: 'Scheduled', claimed: 'Posting…', posting: 'Posting…', posted: 'Posted', done: 'Posted', failed: 'Failed' },
    edit: { queued: 'Waiting for your agent', claimed: 'Your agent picked it up', sent: 'Sent to your agent', working: 'Your agent is reworking it', done: 'Updated', failed: 'Failed' },
    batch: { queued: 'Waiting for your agent', claimed: 'Your agent picked it up', sent: 'Sent to your agent', working: 'Your agent is working on it', done: 'Done', failed: 'Failed' },
  };
  async function refreshDot() { try { const d = await api('/api/pulse'); $('#actDot').hidden = !d.open; $('#actDot').classList.toggle('bad', d.failed > 0); } catch { } }
  // Gap stepper: saves 700 ms after the last tap, so stepping 150 to 90 is one request.
  let spacingTimer = 0;
  function stepSpacing(dir: number) {
    const i = SPACING_STEPS.findIndex(v => v >= SPACING);
    const cur = i < 0 ? SPACING_STEPS.length - 1 : (SPACING_STEPS[i] === SPACING ? i : (dir < 0 ? i : i - 1));
    SPACING = SPACING_STEPS[Math.max(0, Math.min(SPACING_STEPS.length - 1, cur + dir))]; spacingDirty = true; showSpacing();
    clearTimeout(spacingTimer);
    spacingTimer = window.setTimeout(async () => {
      const want = SPACING;
      try { const r = await api('/api/settings', { spacingMin: want }); if (SPACING === want) { SPACING = r.spacingMin; SCHED = r.schedule || SCHED; spacingDirty = false; showSpacing(); SLOT = null; toast(`Scheduled posts keep ${fmtMin(SPACING)} apart`); } }
      catch (e) { spacingDirty = false; toast((e as Error).message); }
    }, 700);
  }
  $('#holdMinus').onclick = () => stepSpacing(-1);
  $('#holdPlus').onclick = () => stepSpacing(1);
  $('#bSignOut').onclick = async () => { try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { } location.href = '/login'; };
  let actDrag = false;
  const isLater = (r: Card) => (r.kind === 'post' || r.kind === 'thread') && r.status === 'queued' && isFinite(+new Date(r.runAt)) && +new Date(r.runAt) > Date.now() + 60000;
  async function openAct() {
    if (actDrag) return;
    openSheet('#shAct'); if (!$('#actList').children.length) $('#actList').innerHTML = '<div class="sec">Loading…</div>';
    try {
      const { requests, schedule } = await api('/api/activity'); if (actDrag) return;
      if (schedule) { SCHED = schedule; if (!spacingDirty) SPACING = schedule.spacingMin; showSpacing(); }
      const groups: [string, (r: Card) => boolean][] = [['Needs attention', r => r.status === 'failed'], ['Scheduled', isLater], ['In progress', r => !isLater(r) && !['done', 'posted', 'failed'].includes(r.status)], ['Done', r => ['done', 'posted'].includes(r.status)]];
      let html = '';
      for (const [name, f] of groups) {
        const rs: Card[] = requests.filter(f); if (!rs.length) continue;
        const lat = name === 'Scheduled'; if (lat) rs.sort((a, b) => +new Date(a.runAt) - +new Date(b.runAt)); // next to post on top
        html += `<div class="sec">${lat && rs.length > 1 ? 'Scheduled · drag to reorder' : name}</div>` + rs.slice(0, name === 'Done' ? 25 : 50).map(r => row(r, lat && rs.length > 1)).join('');
      }
      const top = $('#actList').scrollTop;
      $('#actList').innerHTML = html || '<div class="sec">Nothing yet</div>'; $('#actList').scrollTop = top;
      $$('#actList [data-act]').forEach(b => b.onclick = () => reqAction(b.dataset.id!, b.dataset.act!));
      $$('#actList .hdl').forEach(h => h.onpointerdown = e => dragRow(h, e));
    } catch (e) { $('#actList').innerHTML = `<div class="sec">${esc((e as Error).message)}</div>`; }
  }
  // Drag a waiting post by its handle. The times stay where they are; the posts move between them.
  function dragRow(h: HTMLElement, e: PointerEvent) {
    if (actDrag) return;
    const el = h.closest('.row') as HTMLElement, list = $('#actList'), ids = () => $$('.row[data-rid]', list).map(x => x.dataset.rid!);
    e.preventDefault(); e.stopPropagation(); try { h.setPointerCapture(e.pointerId); } catch { }
    const before = ids().join(); let y0 = e.clientY, last = e.clientY; actDrag = true; el.classList.add('lift'); list.classList.add('sorting');
    const place = () => {
      let dy = last - y0;
      for (; ;) { // the neighbour moves, never the lifted row, so the pointer stays captured
        const prev = el.previousElementSibling as HTMLElement | null, next = el.nextElementSibling as HTMLElement | null;
        if (prev && prev.dataset.rid && dy < -prev.offsetHeight / 2) { const k = prev.offsetHeight; el.after(prev); y0 -= k; dy += k; }
        else if (next && next.dataset.rid && dy > next.offsetHeight / 2) { const k = next.offsetHeight; el.before(next); y0 += k; dy -= k; }
        else break;
      }
      el.style.transform = `translateY(${dy}px)`;
    };
    const move = (ev: PointerEvent) => {
      last = ev.clientY;
      const lr = list.getBoundingClientRect(), s0 = list.scrollTop;
      if (last < lr.top + 36) list.scrollTop -= 14; else if (last > lr.bottom - 36) list.scrollTop += 14;
      y0 -= list.scrollTop - s0; place();
    };
    const end = async () => {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', end); h.removeEventListener('pointercancel', end);
      el.style.transform = ''; el.classList.remove('lift'); list.classList.remove('sorting'); actDrag = false;
      const order = ids(); if (order.join() === before) return;
      try { await api('/api/reorder', { ids: order }); } catch (err) { toast((err as Error).message); }
      openAct();
    };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
  }
  function row(r: Card, sortable: boolean) {
    const lat = isLater(r);
    const st = lat ? 'Scheduled ' + fmtTime(r.runAt) + (r.when === 'auto' ? ' · hot hours' : '') : (LABEL[r.kind] || {})[r.status] || r.status;
    const p = r.payload || {};
    const title = r.kind === 'batch' ? `Batch of ${p.count || 10}${p.text ? ': ' + p.text : ''}` : r.kind === 'edit' ? (p.thread ? `Edit thread: ${p.text || ''}` : `Edit #${r.num}: ${p.text || ''}`) : r.kind === 'thread' ? `Thread (${(p.parts || []).length}): ${p.caption || ''}` : (p.caption || r.title || '');
    const ni = (p.images || []).length, imgs = ni ? `${ni} image${ni > 1 ? 's' : ''} · ` : '';
    const sub = imgs + (r.status === 'failed' ? (r.result || 'Failed') : r.kind === 'thread' && r.result && !lat ? r.result : r.status === 'done' && r.result ? `${st} · ${r.result}` : lat ? st + (r.result ? ' · ' + r.result : '') : r.status === 'posted' && r.result && r.result !== 'posted' ? `${st} · ${r.result}` : `${st} · ${ago(r.updated)}`);
    let a = '';
    const isPostReq = r.kind === 'post' || r.kind === 'thread', inFlight = ['queued', 'claimed', 'posting'].includes(r.status);
    if (isPostReq && inFlight) a = `<button class="a" data-act="cancel" data-id="${esc(r.id)}">${r.url ? 'Stop' : 'Undo'}</button>`;
    else if (isPostReq && /^https:\/\//.test(r.url || '') && r.status !== 'failed') a = `<a class="a" href="${esc(r.url)}" target="_blank" rel="noopener">View</a>`;
    else if (r.status === 'failed') a = `<button class="a" data-act="retry" data-id="${esc(r.id)}">Retry</button>` + (isPostReq && !r.url ? `<button class="a" data-act="cancel" data-id="${esc(r.id)}">Undo</button>` : '');
    else if (r.status === 'queued') a = `<button class="a" data-act="cancel" data-id="${esc(r.id)}">Cancel</button>`;
    const pic = r.thumb ? `<img src="${esc(r.thumb)}" alt="">` : `<div class="ic">${r.kind === 'batch' ? '+' : r.kind === 'edit' ? '✎' : 'Aa'}</div>`;
    const hdl = sortable ? `<button class="hdl" aria-label="Drag to reorder"><svg viewBox="0 0 14 22"><circle cx="4" cy="5" r="1.6"/><circle cx="10" cy="5" r="1.6"/><circle cx="4" cy="11" r="1.6"/><circle cx="10" cy="11" r="1.6"/><circle cx="4" cy="17" r="1.6"/><circle cx="10" cy="17" r="1.6"/></svg></button>` : '';
    return `<div class="row"${sortable ? ` data-rid="${esc(r.id)}"` : ''}>${hdl}${pic}<div class="b"><div class="t">${esc(title)}</div><div class="s${r.status === 'failed' ? ' bad' : ''}">${esc(sub)}</div></div>${a}</div>`;
  }
  async function reqAction(id: string, action: string) {
    if (action === 'retry' && /Check X/i.test(($(`[data-id="${CSS.escape(id)}"]`)?.closest('.row')?.textContent) || '') && !confirm('Retry only if you checked X and the post is not there. Send it again?')) return;
    try { const x = await api('/api/request', { id, action }); toast(action !== 'cancel' ? 'Retrying now' : x.stopped ? `Stopped: ${x.up} of ${x.of} posts are up` : 'Stopped. Back in your feed as a draft'); if (action === 'cancel') { handled.clear(); load(); } openAct(); refreshDot(); }
    catch (e) { toast((e as Error).message); }
  }
  $('#bAct').onclick = openAct;

  document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse(); }, { signal });
  const iv1 = window.setInterval(pulse, 3000);
  const iv2 = window.setInterval(() => { if (!document.hidden && sheetOpen === '#shAct') openAct(); }, 30000);
  load().then(pulse);

  return () => {
    ac.abort(); clearInterval(iv1); clearInterval(iv2); clearTimeout(toastTimer); clearTimeout(tSaveT); clearTimeout(spacingTimer);
    timers.forEach(clearTimeout);
    $$('.card').forEach(c => c.remove());
  };
}
