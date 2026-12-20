// Headless browser walk-through of the running app (phone and desktop). Seeds its own text drafts through the agent API.
// Start the app with X_DRY_RUN=true first, then:
//   BASE_URL=http://localhost:3000 OWNER_PASSCODE=... AGENT_TOKEN=... PLAYWRIGHT=/path/to/playwright-core/index.mjs node tests/e2e/ui.mjs
// CHROMIUM=/path/to/chrome-headless-shell picks a browser binary. Nothing is posted: the server must be in dry-run mode.
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const pw = await import(process.env.PLAYWRIGHT || 'playwright').catch(() => { console.log('Playwright not found: npm i -D playwright, or set PLAYWRIGHT=/path/to/playwright-core/index.mjs'); process.exit(2); });
const { chromium, devices } = pw.chromium ? pw : pw.default;
let failed = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) failed++; };
const agent = (p, body) => fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${process.env.AGENT_TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());

const run = Date.now().toString(36);
const seed = await agent('/api/agent/items', { items: [
  { id: `${run}-a`, num: 101, batch: run, title: 'Cluster routing', caption: '', alts: ['Sharding is a routing problem.', 'Your queue is a database you forgot to index.'], numbers: 'Before/after diagram of entity routing', kind: 'text', version: 1 },
  { id: `${run}-b`, num: 102, batch: run, title: 'Retries', caption: 'Durable workflows make retries boring.', kind: 'text', version: 1 },
  { id: `${run}-c`, num: 103, batch: run, title: 'Tier list', caption: 'Error handling, ranked.', kind: 'text', version: 1 },
  { id: `${run}-d`, num: 104, batch: run, title: 'Trace', caption: 'A failure trace, minute by minute.', kind: 'text', version: 1 },
  { id: `${run}-e`, num: 105, batch: run, title: 'Matrix', caption: 'Queues vs workflows vs actors.', kind: 'text', version: 1 },
] });
ok(seed.added === 5, 'agent seeded 5 drafts');

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
async function signedIn(opts) {
  const ctx = await browser.newContext(opts), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  p.on('console', m => m.type() === 'error' && !/favicon|401|Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto(BASE + '/');
  ok(p.url().endsWith('/login'), 'signed out: redirected to /login');
  await p.fill('input[name=passcode]', 'wrong-passcode'); await p.click('button.primary');
  await p.waitForSelector('.err:has-text("Wrong")');
  await p.fill('input[name=passcode]', process.env.OWNER_PASSCODE); await p.click('button.primary');
  await p.waitForURL(BASE + '/'); await p.waitForSelector('.card:not(.back)');
  return { ctx, p, errs };
}
const front = p => p.locator('.card:not(.back)');

// ---- phone ----
{
  const { ctx, p, errs } = await signedIn({ ...devices['iPhone 14'] });
  const meta = await p.evaluate(() => ({ cap: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content, vp: document.querySelector('meta[name=viewport]')?.content, man: document.querySelector('link[rel=manifest]')?.getAttribute('href') }));
  ok(meta.cap === 'yes' && /viewport-fit=cover/.test(meta.vp) && meta.man === '/manifest.webmanifest', 'PWA meta: apple-mobile-web-app-capable, viewport-fit=cover, manifest');
  // bring our caption-less draft to the front: newest first, so it is the first of this run's three
  const ids = await p.evaluate(() => fetch('/api/feed').then(r => r.json()).then(d => d.items.map(i => i.id)));
  ok(ids.includes(`${run}-a`), 'feed lists the seeded drafts');
  while (!(await front(p).innerText()).includes('Cluster routing')) { await p.click('#fLater'); await p.waitForTimeout(350); }
  ok(await front(p).locator('.cap.none').count() === 1, 'a draft without a caption says so and shows its notes');

  await p.click('#fGo'); await p.waitForSelector('#shPost.on');
  ok(await p.locator('#pWhen button.on').innerText() === 'Schedule', 'post sheet: Schedule is the default');
  await p.waitForSelector('#pSlot:has-text("Next free slot")');
  ok(/15:00|16|17|18|19/.test(await p.locator('#pSlot').innerText()), 'post sheet shows the next hot-hours slot: ' + (await p.locator('#pSlot').innerText()));
  ok(!(await p.locator('#pNotes').isHidden()) && /Before\/after/.test(await p.locator('#pNotes').innerText()), 'notes are shown under the caption box');
  ok(await p.locator('#pGo').isDisabled(), 'empty caption: post button disabled');
  await p.locator('#pChips .chip').nth(0).click();
  ok(await p.inputValue('#pCap') === 'Sharding is a routing problem.', 'tapping a chip fills the empty caption');
  await p.locator('#pChips .chip').nth(1).click();
  ok(await p.inputValue('#pCap') === 'Your queue is a database you forgot to index.', 'tapping another before typing replaces it');
  await p.fill('#pCap', 'My own take.'); await p.dispatchEvent('#pCap', 'input');
  await p.locator('#pChips .chip').nth(0).click();
  ok(await p.inputValue('#pCap') === 'My own take.\n\nSharding is a routing problem.', 'after typing, a chip is appended');
  ok(/\d+ \/ 280/.test(await p.locator('#pCount').innerText()), 'live counter: ' + await p.locator('#pCount').innerText());
  ok(/^Schedule post for /.test(await p.locator('#pGo').innerText()), 'button: ' + await p.locator('#pGo').innerText());
  await p.click('#pGo'); await p.waitForSelector('#toast.on');
  ok(/^Scheduled /.test(await p.locator('#toastT').innerText()), 'toast: ' + await p.locator('#toastT').innerText());
  await p.click('#toastU'); await p.waitForTimeout(800);
  ok(await p.locator('#shPost.on').count() === 1 && (await p.inputValue('#pCap')).startsWith('My own take.'), 'Undo reopens the post sheet with your caption');
  await p.click('#shPost [data-close]'); await p.waitForTimeout(300);

  // swipe left with a touch pointer = skip
  const box = await front(p).boundingBox();
  await front(p).evaluate((el, b) => {
    const ev = (t, x) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: b.y + b.height * 0.75, isPrimary: true }));
    ev('pointerdown', b.x + b.width / 2); for (let k = 1; k <= 10; k++) ev('pointermove', b.x + b.width / 2 - k * 20); ev('pointerup', b.x + b.width / 2 - 200);
  }, box);
  await p.waitForSelector('#toastT:text-is("Skipped")', { timeout: 5000 }).catch(() => {});
  ok(await p.locator('#toastT').innerText() === 'Skipped', 'touch swipe left skips');
  await p.waitForTimeout(400);
  await p.click('#bSkipped'); await p.waitForSelector('#skipList .row');
  ok(/Cluster routing|My own take/.test(await p.locator('#skipList .row').first().innerText()), 'Skipped sheet lists it');
  await p.locator('#skipList .row').first().locator('button.a').click(); await p.waitForTimeout(500);
  await p.click('#shSkip [data-close]'); await p.waitForTimeout(300);
  ok((await front(p).innerText()).includes('Cluster routing'), 'Restore puts it back as the front card');

  // Post now (the server's hold is short in dry-run e2e), then the Activity sheet shows it posted
  await p.click('#fGo'); await p.waitForSelector('#shPost.on');
  await p.click('#pWhen button[data-w=now]');
  ok(await p.locator('#pGo').innerText() === 'Post now', 'Now: button says Post now');
  await p.click('#pGo'); await p.waitForSelector('#toast.on');
  ok(/^Posting in/.test(await p.locator('#toastT').innerText()), 'toast: ' + await p.locator('#toastT').innerText());
  await p.waitForTimeout(8000);
  await p.click('#bAct'); await p.waitForSelector('#actList .row');
  const act = await p.locator('#actList').innerText();
  ok(/Posted/.test(act) && /Dry run/.test(act), 'Activity: posted (dry run)');
  ok(/Gap between posts/.test(await p.locator('#shAct').innerText()), 'Activity: spacing control');
  ok(/X account/.test(await p.locator('#xRow').innerText()) && /Connect|Disconnect|Reconnect/.test(await p.locator('#xBtn').innerText()), 'Activity: X account row: ' + await p.locator('#xWho').innerText());
  await p.click('#holdPlus'); await p.waitForTimeout(1200);
  ok(/3 h/.test(await p.locator('#holdMin').innerText()), 'spacing stepper: 2 h 30 min -> 3 h');
  await p.click('#holdMinus'); await p.waitForTimeout(1200);
  await p.click('#shAct [data-close]'); await p.waitForTimeout(300);

  // edit request
  await p.click('#fEd'); await p.waitForSelector('#shEdit.on');
  await p.fill('#eTxt', 'Make it a trade-off matrix'); await p.click('#eGo'); await p.waitForSelector('#toast.on');
  ok(/Sent to your agent/.test(await p.locator('#toastT').innerText()), 'edit request sent');
  const pending = await agent('/api/agent/pending');
  ok(pending.requests.some(r => r.payload.text === 'Make it a trade-off matrix'), 'agent sees the edit request');

  // thread
  await p.locator('.card:not(.back) .mk').click(); await p.waitForSelector('#shMake.on');
  await p.locator('#makeList input[type=checkbox]').nth(1).check();
  await p.click('#makeGo'); await p.waitForSelector('#shThread.on');
  ok(await p.locator('#tParts .tp').count() === 2, 'thread editor shows both posts');
  await p.click('#tAddText'); await p.keyboard.type('And a closing text post.'); await p.waitForTimeout(900);
  ok(/Saved/.test(await p.locator('#tSaved').innerText()), 'thread autosaves');
  await p.click('#tWhen button[data-w=now]'); await p.click('#tGo'); await p.waitForSelector('#toast.on');
  ok(/^Posting 3 posts in/.test(await p.locator('#toastT').innerText()), 'thread toast: ' + await p.locator('#toastT').innerText());
  ok(errs.length === 0, 'phone: no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await ctx.close();
}

// ---- desktop ----
{
  const { ctx, p, errs } = await signedIn({ viewport: { width: 1440, height: 900 } });
  ok(await p.locator('#bView').isVisible(), 'desktop: grid button is shown');
  await p.click('#bView'); await p.waitForTimeout(300);
  const tiles = await p.locator('#grid .tile').count();
  ok(tiles >= 2, `grid shows ${tiles} tiles`);
  await p.locator('#grid .tile').nth(0).hover(); await p.keyboard.press('ArrowRight'); await p.waitForSelector('#shPost.on');
  ok(true, 'arrow right on a tile opens the post sheet');
  await p.keyboard.press('Escape'); await p.click('#shPost [data-close]'); await p.waitForTimeout(300);
  await p.locator('#grid .tile').nth(0).hover(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(500);
  ok(await p.locator('#grid .tile').count() === tiles - 1, 'arrow left skips the hovered tile');
  await p.click('#bView');
  ok(errs.length === 0, 'desktop: no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
