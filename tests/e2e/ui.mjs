// Headless browser walk-through of the running app (phone and desktop). Seeds its own text drafts through the agent API.
// Start the app with X_DRY_RUN=true first, then:
//   BASE_URL=http://localhost:3000 OWNER_PASSCODE=... AGENT_TOKEN=... PLAYWRIGHT=/path/to/playwright-core/index.mjs node tests/e2e/ui.mjs
// CHROMIUM=/path/to/chrome-headless-shell picks a browser binary. Nothing is posted: the server must be in dry-run mode.
const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/u, "");
const pw = await import(process.env.PLAYWRIGHT || "playwright").catch(() => {
  console.log(
    "Playwright not found: npm i -D playwright, or set PLAYWRIGHT=/path/to/playwright-core/index.mjs",
  );
  process.exit(2);
});
const { chromium, devices } = pw.chromium ? pw : pw.default;
let failed = 0;
const ok = (c, m) => {
  console.log((c ? "  ok   " : "  FAIL ") + m);
  if (!c) {
    failed += 1;
  }
};
const agent = async (p, body) => {
  const r = await fetch(BASE + p, {
    body: body && JSON.stringify(body),
    headers: {
      authorization: `Bearer ${process.env.AGENT_TOKEN}`,
      "content-type": "application/json",
    },
    method: body ? "POST" : "GET",
  });
  return r.json();
};
/** The rendered text (Playwright innerText) of a single-element locator, for log messages. */
const shown = async (loc) => {
  const texts = await loc.allInnerTexts();
  return texts.join("");
};
/** textContent, with a missing node read as empty text. */
const text = async (loc) => (await loc.textContent()) ?? "";
/** Whether the locator appears within the timeout. */
const appears = async (loc, timeout) => {
  try {
    await loc.waitFor({ timeout });
    return true;
  } catch {
    return false;
  }
};
/** Swallow an optional wait that timed out; the next check reports the outcome. */
const ignore = () => null;

const run = Date.now().toString(36);
const seed = await agent("/api/agent/items", {
  items: [
    {
      alts: ["Sharding is a routing problem.", "Your queue is a database you forgot to index."],
      batch: run,
      caption: "",
      id: `${run}-a`,
      kind: "text",
      num: 101,
      numbers: "Before/after diagram of entity routing",
      title: "Cluster routing",
      version: 1,
    },
    {
      batch: run,
      caption: "Durable workflows make retries boring.",
      id: `${run}-b`,
      kind: "text",
      num: 102,
      title: "Retries",
      version: 1,
    },
    {
      batch: run,
      caption: "Error handling, ranked.",
      id: `${run}-c`,
      kind: "text",
      num: 103,
      title: "Tier list",
      version: 1,
    },
    {
      batch: run,
      caption: "A failure trace, minute by minute.",
      id: `${run}-d`,
      kind: "text",
      num: 104,
      title: "Trace",
      version: 1,
    },
    {
      batch: run,
      caption: "Queues vs workflows vs actors.",
      id: `${run}-e`,
      kind: "text",
      num: 105,
      title: "Matrix",
      version: 1,
    },
  ],
});
ok(seed.added === 5, "agent seeded 5 drafts");

const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
);
const signedIn = async (opts) => {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  p.on(
    "console",
    (m) =>
      m.type() === "error" &&
      !/favicon|401|Failed to load resource/u.test(m.text()) &&
      errs.push(m.text()),
  );
  await p.goto(`${BASE}/`);
  ok(p.url().endsWith("/login"), "signed out: redirected to /login");
  await p.fill("input[name=passcode]", "wrong-passcode");
  await p.click("button.primary");
  await p.waitForSelector('.err:has-text("Wrong")');
  await p.fill("input[name=passcode]", process.env.OWNER_PASSCODE);
  await p.click("button.primary");
  await p.waitForURL(`${BASE}/`);
  await p.waitForSelector(".card:not(.back)");
  return { ctx, errs, p };
};
const front = (p) => p.locator(".card:not(.back)");
/** Press Later until the card whose text includes `title` is in front, one card at a time. */
const bringToFront = async (p, title) => {
  const current = await front(p).textContent();
  if (current.includes(title)) {
    return;
  }
  await p.click("#fLater");
  await p.waitForTimeout(350);
  await bringToFront(p, title);
};
const SHOTS = process.env.SHOTS || "";
const shot = async (p, name) => {
  if (SHOTS) {
    await p.screenshot({ path: `${SHOTS}/${name}.png` });
  }
};

// ---- phone ----
{
  const { ctx, p, errs } = await signedIn({ ...devices["iPhone 14"] });
  const meta = await p.evaluate(() => ({
    cap: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content,
    man: document.querySelector("link[rel=manifest]")?.getAttribute("href"),
    vp: document.querySelector("meta[name=viewport]")?.content,
  }));
  await shot(p, "phone-front");
  ok(
    meta.cap === "yes" &&
      /viewport-fit=cover/u.test(meta.vp) &&
      meta.man === "/manifest.webmanifest",
    "PWA meta: apple-mobile-web-app-capable, viewport-fit=cover, manifest",
  );
  // bring our caption-less draft to the front: newest first, so it is the first of this run's three
  const ids = await p.evaluate(() =>
    fetch("/api/feed")
      .then((r) => r.json())
      .then((d) => d.items.map((i) => i.id)),
  );
  ok(ids.includes(`${run}-a`), "feed lists the seeded drafts");
  await bringToFront(p, "Cluster routing");
  ok(
    (await front(p).locator(".cap.none").count()) === 1,
    "a draft without a caption says so and shows its notes",
  );

  await p.click("#fGo");
  await p.waitForSelector("#shPost.on");
  ok(
    (await p.locator("#pWhen button.on").textContent()) === "Schedule",
    "post sheet: Schedule is the default",
  );
  await p.waitForSelector('#pSlot:has-text("Next free slot")');
  ok(
    /15:00|16|17|18|19/u.test(await p.locator("#pSlot").textContent()),
    `post sheet shows the next hot-hours slot: ${await shown(p.locator("#pSlot"))}`,
  );
  ok(
    !(await p.locator("#pNotes").isHidden()) &&
      /Before\/after/u.test(await p.locator("#pNotes").textContent()),
    "notes are shown under the caption box",
  );
  ok(await p.locator("#pGo").isDisabled(), "empty caption: post button disabled");
  await p.locator("#pChips .chip").nth(0).click();
  ok(
    (await p.inputValue("#pCap")) === "Sharding is a routing problem.",
    "tapping a chip fills the empty caption",
  );
  await p.locator("#pChips .chip").nth(1).click();
  ok(
    (await p.inputValue("#pCap")) === "Your queue is a database you forgot to index.",
    "tapping another before typing replaces it",
  );
  await p.fill("#pCap", "My own take.");
  await p.dispatchEvent("#pCap", "input");
  await p.locator("#pChips .chip").nth(0).click();
  ok(
    (await p.inputValue("#pCap")) === "My own take.\n\nSharding is a routing problem.",
    "after typing, a chip is appended",
  );
  ok(
    /\d+ \/ 280/u.test(await p.locator("#pCount").textContent()),
    `live counter: ${await shown(p.locator("#pCount"))}`,
  );
  const scheduleLabel = await text(p.locator("#pGo"));
  ok(scheduleLabel.startsWith("Schedule post for "), `button: ${await shown(p.locator("#pGo"))}`);
  await p.click("#pGo");
  await p.waitForSelector("#toast.on");
  const scheduledToast = await text(p.locator("#toastT"));
  ok(scheduledToast.startsWith("Scheduled "), `toast: ${await shown(p.locator("#toastT"))}`);
  await p.click("#toastU");
  await p.waitForTimeout(800);
  const reopened = (await p.locator("#shPost.on").count()) === 1;
  const reopenedCaption = reopened ? await p.inputValue("#pCap") : "";
  ok(
    reopened && reopenedCaption.startsWith("My own take."),
    "Undo reopens the post sheet with your caption",
  );
  await p.click("#shPost [data-close]");
  await p.waitForTimeout(300);

  // swipe left with a touch pointer = skip
  const box = await front(p).boundingBox();
  await front(p).evaluate((el, b) => {
    const ev = (t, x) =>
      el.dispatchEvent(
        new PointerEvent(t, {
          bubbles: true,
          clientX: x,
          clientY: b.y + b.height * 0.75,
          isPrimary: true,
          pointerId: 7,
          pointerType: "touch",
        }),
      );
    ev("pointerdown", b.x + b.width / 2);
    for (let k = 1; k <= 10; k += 1) {
      ev("pointermove", b.x + b.width / 2 - k * 20);
    }
    ev("pointerup", b.x + b.width / 2 - 200);
  }, box);
  await p.waitForSelector('#toastT:text-is("Skipped")', { timeout: 5000 }).catch(ignore);
  ok((await p.locator("#toastT").textContent()) === "Skipped", "touch swipe left skips");
  await p.waitForSelector("#rejectBar:not([hidden])");
  await shot(p, "phone-reject-bar");
  await p.fill("#rbTxt", "The hook is too abstract");
  await p.click("#rbSave");
  await p.waitForTimeout(600);
  await p.click("#bSkipped");
  await p.waitForSelector("#skipList .row");
  ok(
    /open/u.test(await p.locator("#skipList .rst").first().textContent()),
    "Skipped sheet: reason with an open badge",
  );
  const open = await agent("/api/agent/rejections");
  ok(
    open.rejections.some((r) => r.reason === "The hook is too abstract"),
    "agent lists the open reason",
  );
  await agent("/api/agent/rejections/settle", {
    ids: open.rejections.map((r) => r.id),
    note: "prefer concrete hooks",
  });
  await p.click("#shSkip [data-close]");
  await p.waitForTimeout(300);
  await p.click("#bSkipped");
  await p.waitForSelector("#skipList .rst.settled");
  ok(true, "Skipped sheet: settled badge after the agent settles it");
  await shot(p, "phone-skipped");
  ok(
    /Cluster routing|My own take/u.test(await p.locator("#skipList .row").first().textContent()),
    "Skipped sheet lists it",
  );
  await p.locator("#skipList .row").first().locator("button.a[data-i]").click();
  await p.waitForTimeout(500);
  await p.click("#shSkip [data-close]");
  await p.waitForTimeout(300);
  const restored = await front(p).textContent();
  ok(restored.includes("Cluster routing"), "Restore puts it back as the front card");

  // Post now (the server's hold is short in dry-run e2e), then the Activity sheet shows it posted
  await p.click("#fGo");
  await p.waitForSelector("#shPost.on");
  await p.click("#pWhen button[data-w=now]");
  ok((await p.locator("#pGo").textContent()) === "Post now", "Now: button says Post now");
  await p.click("#pGo");
  await p.waitForSelector("#toast.on");
  const postingToast = await text(p.locator("#toastT"));
  ok(postingToast.startsWith("Posting in"), `toast: ${await shown(p.locator("#toastT"))}`);
  await p.waitForTimeout(8000);
  await p.click("#bAct");
  await p.waitForSelector("#actList .row");
  const act = await p.locator("#actList").textContent();
  ok(/Posted/u.test(act) && /Dry run/u.test(act), "Activity: posted (dry run)");
  ok(
    /Gap between posts/u.test(await p.locator("#shAct").textContent()),
    "Activity: spacing control",
  );
  ok(
    /X account/u.test(await p.locator("#xRow").textContent()) &&
      /Connect|Disconnect|Reconnect/u.test(await p.locator("#xBtn").textContent()),
    `Activity: X account row: ${await shown(p.locator("#xWho"))}`,
  );
  await p.click("#holdPlus");
  await p.waitForTimeout(1200);
  ok(/3 h/u.test(await p.locator("#holdMin").textContent()), "spacing stepper: 2 h 30 min -> 3 h");
  await p.click("#holdMinus");
  await p.waitForTimeout(1200);
  await p.click("#shAct [data-close]");
  await p.waitForTimeout(300);

  // edit request
  await p.click("#fEd");
  await p.waitForSelector("#shEdit.on");
  await p.fill("#eTxt", "Make it a trade-off matrix");
  await p.click("#eGo");
  await p.waitForSelector("#toast.on");
  ok(
    /Sent back for regeneration/u.test(await p.locator("#toastT").textContent()),
    "edit request sent",
  );
  const pending = await agent("/api/agent/pending");
  const editReq = pending.requests.find((r) => r.payload.text === "Make it a trade-off matrix");
  ok(Boolean(editReq), "agent sees the edit request");
  // the card stays in the deck (last) with its live regeneration state; its Activity row brings it to the front
  await p.waitForTimeout(600);
  await p.click("#bAct");
  const editRow = p
    .locator("#actList .row.open", { hasText: "waiting for your agent" })
    .filter({ hasText: "trade-off matrix" })
    .first();
  ok(await appears(editRow, 8000), "Activity: the edit row shows its live status");
  await shot(p, "phone-activity");
  await editRow.click();
  await p.waitForTimeout(500);
  ok(
    (await p.locator("#shAct.on").count()) === 0 &&
      /Sent to your agent/u.test(await front(p).textContent()),
    "tapping the edit row opens the card in the feed",
  );
  ok(
    /trade-off matrix/u.test(await front(p).locator(".regen").textContent()),
    "regenerating card shows the guidance note",
  );
  await shot(p, "phone-regen-queued");
  await agent("/api/agent/claim", { id: editReq.id });
  await p
    .waitForSelector('.card:not(.back) .regen[data-s="claimed"]', { timeout: 5000 })
    .catch(ignore);
  ok(
    /In progress/u.test(await front(p).locator(".regen").textContent()),
    "live: In progress as soon as the agent claims it (no reload)",
  );
  await shot(p, "phone-regen-claimed");
  await agent("/api/agent/status", {
    id: editReq.id,
    result: "reworked as a matrix",
    status: "done",
  });
  await p.waitForSelector('#toastT:has-text("revised")', { timeout: 5000 }).catch(ignore);
  ok(
    /revised/u.test(await p.locator("#toastT").textContent()),
    "live: the revised card lands with a toast",
  );
  ok((await p.locator(".card .tag.up").count()) >= 1, "the revised card is tagged Updated");
  await shot(p, "phone-revised");
  // any other row opens its details
  await p.click("#bAct");
  await p.waitForSelector('#actList .row.open:has-text("Posted")');
  await p.locator("#actList .row.open", { hasText: "Posted" }).first().click();
  await p.waitForSelector("#shDetail.on");
  await p.waitForSelector("#dBody .dst");
  ok(
    /Posted/u.test(await p.locator("#dBody").textContent()),
    "tapping a posted row opens its details",
  );
  await shot(p, "phone-detail");
  await p.click("#dClose");
  await p.waitForTimeout(300);

  // thread
  await p.waitForSelector("#toast:not(.on)");
  await p.locator(".card:not(.back) .mk").click();
  await p.waitForSelector("#shMake.on");
  await p.locator("#makeList input[type=checkbox]").nth(1).check();
  await p.click("#makeGo");
  await p.waitForSelector("#shThread.on");
  ok((await p.locator("#tParts .tp").count()) === 2, "thread editor shows both posts");
  await p.click("#tAddText");
  await p.keyboard.type("And a closing text post.");
  await p.waitForTimeout(900);
  ok(/Saved/u.test(await p.locator("#tSaved").textContent()), "thread autosaves");
  await p.click("#tWhen button[data-w=now]");
  await p.click("#tGo");
  await p.waitForSelector("#toast.on");
  const threadToast = await text(p.locator("#toastT"));
  ok(
    threadToast.startsWith("Posting 3 posts in"),
    `thread toast: ${await shown(p.locator("#toastT"))}`,
  );
  ok(errs.length === 0, `phone: no page errors${errs.length ? `: ${errs.join(" | ")}` : ""}`);
  await ctx.close();
}

// ---- desktop ----
{
  const { ctx, p, errs } = await signedIn({ viewport: { height: 900, width: 1440 } });
  ok(await p.locator("#bView").isVisible(), "desktop: grid button is shown");
  await p.click("#bView");
  await p.waitForTimeout(300);
  const tiles = await p.locator("#grid .tile").count();
  ok(tiles >= 2, `grid shows ${tiles} tiles`);
  await p.locator("#grid .tile").nth(0).hover();
  await p.keyboard.press("ArrowRight");
  await p.waitForSelector("#shPost.on");
  ok(true, "arrow right on a tile opens the post sheet");
  await p.keyboard.press("Escape");
  await p.click("#shPost [data-close]");
  await p.waitForTimeout(300);
  await p.locator("#grid .tile").nth(0).hover();
  await p.keyboard.press("ArrowLeft");
  await p.waitForTimeout(500);
  ok((await p.locator("#grid .tile").count()) === tiles - 1, "arrow left skips the hovered tile");
  await p.click("#bView");
  ok(errs.length === 0, `desktop: no page errors${errs.length ? `: ${errs.join(" | ")}` : ""}`);
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
