// Headless walk-through of the running app on a phone (iPhone-sized, touch, notch insets) and a desktop window. It
// seeds its own drafts through the agent API and drives the agent's side of a regeneration (claim, heartbeat, a new
// version) to watch the card's live states. Nothing is posted: start the app in dry-run mode first.
//
//   X_DRY_RUN=true POST_NOW_HOLD_SECONDS=2 npm run dev   (against a local Convex deployment)
//   BASE_URL=http://localhost:3000 OWNER_PASSCODE=... AGENT_TOKEN=... \
//   CHROMIUM=$HOME/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell \
//   node tests/e2e/ui.ts
//
// SHOTS=/some/dir saves a screenshot at each step.
import * as Schema from "effect/Schema";
import { chromium, devices } from "playwright-core";
import type { Browser, BrowserContextOptions, CDPSession, Locator, Page } from "playwright-core";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/u, "");
const PASSCODE = process.env.OWNER_PASSCODE ?? "";
const AGENT_TOKEN = process.env.AGENT_TOKEN ?? "";
const SHOTS = process.env.SHOTS ?? "";
const RUN = Date.now().toString(36);

let failed = 0;
const report = (passed: boolean, message: string) => {
  process.stdout.write(`${passed ? "  ok   " : "  FAIL "}${message}\n`);
  if (!passed) {
    failed += 1;
  }
};

// ---- the agent's side, over its HTTP API ----

const AgentReplySchema = Schema.Struct({
  added: Schema.optional(Schema.Finite),
  rejections: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.String })),
  ),
  requests: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        payload: Schema.Struct({ text: Schema.optional(Schema.String) }),
      }),
    ),
  ),
});
const decodeReply = Schema.decodeUnknownSync(AgentReplySchema);

const agent = async (path: string, body?: Schema.JsonObject) => {
  const response = await fetch(`${BASE}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${AGENT_TOKEN}`, "content-type": "application/json" },
    method: body === undefined ? "GET" : "POST",
  });
  return decodeReply(await response.json());
};

interface DraftFields {
  readonly alts?: readonly string[];
  readonly numbers?: string;
}

const draft = (
  suffix: string,
  num: number,
  title: string,
  caption: string,
  fields: DraftFields = {},
) => ({
  alts: fields.alts ?? [],
  batch: RUN,
  caption,
  id: `${RUN}-${suffix}`,
  kind: "text",
  num,
  numbers: fields.numbers ?? "",
  title,
  version: 1,
});

const DRAFTS = [
  draft("a", 101, "Cluster routing", "", {
    alts: ["Sharding is a routing problem.", "Your queue is a database you forgot to index."],
    numbers: "Before/after diagram of entity routing",
  }),
  draft("b", 102, "Retries", "Durable workflows make retries boring."),
  draft("c", 103, "Tier list", "Error handling, ranked."),
  draft("d", 104, "Trace", "A failure trace, minute by minute."),
  draft("e", 105, "Matrix", "Queues vs workflows vs actors."),
  draft("f", 106, "Backpressure", "Backpressure is a feature."),
];

// ---- browser helpers ----

const shot = async (page: Page, name: string) => {
  if (SHOTS !== "") {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
};

/** Whether a wait ended well (a timeout reads as false; the next report says what was missing). */
const succeeds = async (task: Promise<unknown>) => {
  try {
    await task;
    return true;
  } catch {
    return false;
  }
};

/** Whether the locator shows up within the timeout. */
const appears = async (locator: Locator, timeout = 8000) =>
  await succeeds(locator.first().waitFor({ timeout }));

const front = (page: Page) => page.getByTestId("card-front");
const frontId = async (page: Page) => (await front(page).getAttribute("data-card-id")) ?? "";
/** The newest toast with this text (sonner lists the newest first; an older one may still be on screen). */
const toast = (page: Page, text: RegExp | string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text }).first();

/** Press Later until the card is in front (one card at a time, waiting for each to move). */
const bringToFront = async (page: Page, id: string, tries = 80): Promise<boolean> => {
  const current = await frontId(page);
  if (current === id) {
    return true;
  }
  if (tries === 0) {
    return false;
  }
  await page.getByTestId("action-later").click();
  const moved = await succeeds(
    page.waitForFunction(
      (before) =>
        document.querySelector<HTMLElement>("[data-testid=card-front]")?.dataset.cardId !== before,
      current,
      { timeout: 5000 },
    ),
  );
  // Later can refuse (a card waiting for its revision, or nothing else in the queue): stop there.
  return moved && (await bringToFront(page, id, tries - 1));
};

/** Real touches through the DevTools protocol (they arrive as touch pointer events, capturable like a finger's). */
const touchMoves = async (
  cdp: CDPSession,
  points: readonly { readonly x: number; readonly y: number }[],
) => {
  const [point, ...rest] = points;
  if (point === undefined) {
    return;
  }
  await cdp.send("Input.dispatchTouchEvent", { touchPoints: [point], type: "touchMove" });
  await touchMoves(cdp, rest);
};

/** A finger drag from a point of the element (`from` is the height fraction), by dx/dy pixels. */
const touchDrag = async (cdp: CDPSession, locator: Locator, dx: number, dy: number, from = 0.6) => {
  const box = await locator.boundingBox();
  if (box === null) {
    return;
  }
  const x0 = box.x + box.width / 2;
  const y0 = box.y + box.height * from;
  await cdp.send("Input.dispatchTouchEvent", {
    touchPoints: [{ x: x0, y: y0 }],
    type: "touchStart",
  });
  await touchMoves(
    cdp,
    Array.from({ length: 12 }, (_, step) => ({
      x: x0 + (dx * (step + 1)) / 12,
      y: y0 + (dy * (step + 1)) / 12,
    })),
  );
  await cdp.send("Input.dispatchTouchEvent", { touchPoints: [], type: "touchEnd" });
};

const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !/favicon|401|Failed to load resource/u.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  return errors;
};

const signedIn = async (browser: Browser, options: BrowserContextOptions, insets: boolean) => {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (insets) {
    // An iPhone with a notch and a home indicator: env(safe-area-inset-*) answers these.
    await cdp.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { bottom: 34, left: 0, right: 0, top: 47 },
    });
  }
  const errors = errorsOf(page);
  await page.goto(`${BASE}/`);
  report(page.url().endsWith("/login"), "signed out: redirected to /login");
  await page.getByTestId("passcode").fill("wrong-passcode");
  await page.getByTestId("sign-in").click();
  report(
    await appears(page.getByTestId("login-error").filter({ hasText: /Wrong/u })),
    "a wrong passcode says so",
  );
  await page.getByTestId("passcode").fill(PASSCODE);
  await page.getByTestId("sign-in").click();
  await page.waitForURL(`${BASE}/`);
  report(await appears(front(page), 15_000), "signed in: the deck shows a front card");
  return { cdp, context, errors, page };
};

// ---- full screen ----

interface Frame {
  readonly actionBottom: number;
  readonly actionPadBottom: string;
  readonly appHeight: number;
  readonly appLeft: number;
  readonly appTop: number;
  readonly appWidth: number;
  readonly bodyHeight: number;
  readonly bodyMargin: string;
  readonly htmlHeight: number;
  readonly innerHeight: number;
  readonly innerWidth: number;
  readonly scrollWidth: number;
  readonly topPad: string;
}

const frameOf = (page: Page): Promise<Frame> =>
  page.evaluate(() => {
    const shell = document.querySelector("[data-testid=app-shell]");
    const bar = document.querySelector("[data-testid=action-bar]");
    const top = document.querySelector("[data-testid=top-bar]");
    const app = shell?.getBoundingClientRect();
    return {
      actionBottom: bar?.getBoundingClientRect().bottom ?? 0,
      actionPadBottom: bar === null ? "0px" : getComputedStyle(bar).paddingBottom,
      appHeight: app?.height ?? 0,
      appLeft: app?.left ?? -1,
      appTop: app?.top ?? -1,
      appWidth: app?.width ?? 0,
      bodyHeight: document.body.getBoundingClientRect().height,
      bodyMargin: getComputedStyle(document.body).margin,
      htmlHeight: document.documentElement.getBoundingClientRect().height,
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      topPad: top === null ? "0px" : getComputedStyle(top).paddingTop,
    };
  });

/** Two lengths match to the pixel. */
const near = (left: number, right: number) => Math.abs(left - right) <= 1;

/** A computed CSS length ("34px") in pixels. */
const pixels = (length: string) => Number(length.replace(/px$/u, ""));

const checkFullScreen = async (page: Page, label: string, insets: boolean) => {
  const frame = await frameOf(page);
  report(
    near(frame.htmlHeight, frame.innerHeight) &&
      near(frame.bodyHeight, frame.innerHeight) &&
      near(frame.appHeight, frame.innerHeight),
    `${label}: html, body and app shell fill the viewport height (${frame.appHeight} / ${frame.innerHeight})`,
  );
  report(
    frame.scrollWidth <= frame.innerWidth,
    `${label}: no horizontal scroll (${frame.scrollWidth} / ${frame.innerWidth})`,
  );
  report(
    frame.bodyMargin === "0px" &&
      frame.appTop === 0 &&
      frame.appLeft === 0 &&
      near(frame.appWidth, frame.innerWidth),
    `${label}: edge to edge, no outer margins`,
  );
  if (insets) {
    report(
      pixels(frame.topPad) >= 47,
      `${label}: the top bar clears the status bar (${frame.topPad})`,
    );
    report(
      pixels(frame.actionPadBottom) >= 34 && frame.actionBottom <= frame.innerHeight + 1,
      `${label}: the thumb bar sits above the home indicator (${frame.actionPadBottom} pad)`,
    );
  }
};

const checkMeta = async (page: Page) => {
  const meta = await page.evaluate(() => ({
    capable: document
      .querySelector('meta[name="apple-mobile-web-app-capable"]')
      ?.getAttribute("content"),
    manifest: document.querySelector("link[rel=manifest]")?.getAttribute("href"),
    status: document
      .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
      ?.getAttribute("content"),
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    viewport: document.querySelector("meta[name=viewport]")?.getAttribute("content") ?? "",
  }));
  report(
    meta.capable === "yes" &&
      meta.manifest === "/manifest.webmanifest" &&
      meta.status === "black-translucent" &&
      meta.theme === "#0a0a0a" &&
      /viewport-fit=cover/u.test(meta.viewport),
    "PWA meta: home-screen capable, translucent status bar, theme #0a0a0a, viewport-fit=cover, manifest",
  );
};

// ---- phone ----

const seeded = (suffix: string) => `${RUN}-${suffix}`;

const phonePostSheet = async (page: Page) => {
  await page.getByTestId("action-post").click();
  const sheet = page.getByTestId("post-sheet");
  report(await appears(sheet), "post sheet opens");
  report(
    (await page.getByTestId("post-when-auto").getAttribute("data-state")) === "on",
    "post sheet: Schedule is the default",
  );
  report(
    await appears(page.getByTestId("post-when-slot").filter({ hasText: "Next free slot" })),
    "post sheet shows the next hot-hours slot",
  );
  report(
    /Before\/after/u.test((await page.getByTestId("post-notes").textContent()) ?? ""),
    "notes show under the caption",
  );
  report(
    await page.getByTestId("post-submit").isDisabled(),
    "empty caption: the post button is disabled",
  );
  const caption = page.getByTestId("post-caption");
  await page.getByTestId("post-option").nth(0).click();
  report(
    (await caption.inputValue()) === "Sharding is a routing problem.",
    "a caption option fills the empty caption",
  );
  await page.getByTestId("post-option").nth(1).click();
  report(
    (await caption.inputValue()) === "Your queue is a database you forgot to index.",
    "another option before typing replaces it",
  );
  await caption.fill("My own take.");
  await page.getByTestId("post-option").nth(0).click();
  report(
    (await caption.inputValue()) === "My own take.\n\nSharding is a routing problem.",
    "after typing, an option is added at the end",
  );
  report(
    /\d+ \/ 280/u.test((await page.getByTestId("post-count").textContent()) ?? ""),
    "live X length counter",
  );
  const label = (await page.getByTestId("post-submit").textContent()) ?? "";
  report(label.startsWith("Schedule post for "), `submit says when: ${label}`);
  await shot(page, "phone-post-sheet");
  await page.getByTestId("post-submit").click();
  const scheduled = toast(page, /^Scheduled /u);
  report(await appears(scheduled), "scheduling shows a toast with Undo");
  await scheduled.getByRole("button", { name: "Undo" }).click();
  report(await appears(sheet), "Undo reopens the post sheet");
  const kept = await caption.inputValue();
  report(kept.startsWith("My own take."), "…with the caption as it was");
};

const phoneDrawerDismiss = async (page: Page, cdp: CDPSession) => {
  const sheet = page.getByTestId("post-sheet");
  await page.waitForTimeout(700);
  await touchDrag(cdp, sheet, 0, 420, 0.05);
  report(
    await succeeds(sheet.waitFor({ state: "hidden", timeout: 5000 })),
    "dragging the sheet down dismisses it",
  );
};

/**
 * iOS keeps the layout viewport tall and shrinks only visualViewport. Real phones also shift
 * `offsetTop` when focusing a field — pass both so the sheet pins with top+height (not bottom+inset).
 */
const simulateKeyboard = async (page: Page, inset: number, offsetTop = 0) => {
  await page.evaluate(
    ({ keyboard, offset }) => {
      const visual = window.visualViewport;
      if (visual === null) {
        return;
      }
      const height = Math.max(0, window.innerHeight - keyboard - offset);
      Object.defineProperty(visual, "height", { configurable: true, get: () => height });
      Object.defineProperty(visual, "offsetTop", { configurable: true, get: () => offset });
      visual.dispatchEvent(new Event("resize"));
      visual.dispatchEvent(new Event("scroll"));
    },
    { keyboard: inset, offset: offsetTop },
  );
};

const rejectBarInVisualViewport = (page: Page) =>
  page.evaluate(() => {
    const visual = window.visualViewport;
    const bar = document.querySelector<HTMLElement>("[data-testid=reject-bar]");
    const save = document.querySelector("[data-testid=reject-bar-save]");
    const notNow = [...(bar?.querySelectorAll("button") ?? [])].find((node) =>
      /Not now/u.test(node.textContent ?? ""),
    );
    if (visual === null || bar === null || save === null || notNow === undefined) {
      return { ok: false, reason: "missing nodes" };
    }
    const visibleTop = visual.offsetTop;
    const visibleBottom = visual.offsetTop + visual.height;
    const barBox = bar.getBoundingClientRect();
    const saveBox = save.getBoundingClientRect();
    const notNowBox = notNow.getBoundingClientRect();
    // 2px fudge for subpixel / ring; sheet must fill the visible band; actions stay tappable.
    const within = (rect: DOMRect) =>
      rect.top >= visibleTop - 2 && rect.bottom <= visibleBottom + 2;
    const fills =
      Math.abs(barBox.top - visibleTop) <= 2 && Math.abs(barBox.bottom - visibleBottom) <= 2;
    return {
      barBottom: barBox.bottom,
      barHeight: Math.round(barBox.height),
      barTop: barBox.top,
      fills,
      inset: Math.round(window.innerHeight - visual.height - visual.offsetTop),
      offsetTop: visual.offsetTop,
      ok: fills && within(saveBox) && within(notNowBox),
      saveBottom: saveBox.bottom,
      styleHeight: bar.style.height,
      styleTop: bar.style.top,
      visibleBottom,
      visibleHeight: Math.round(visual.height),
    };
  });

const phoneSkipAndReason = async (page: Page, cdp: CDPSession) => {
  const skippedId = await frontId(page);
  await touchDrag(cdp, front(page), -260, 0, 0.8);
  report(await appears(toast(page, "Skipped")), "a touch swipe left skips");
  report(await appears(page.getByTestId("reject-bar")), "the reason sheet asks why");
  await shot(page, "phone-reject-bar");
  await page.getByTestId("reject-bar-input").fill("The hook is too abstract");
  // ~280px keyboard + iOS visualViewport.offsetTop shift: pin with top+height, not bottom+inset.
  await simulateKeyboard(page, 280, 40);
  report(
    await succeeds(
      page.waitForFunction(
        () => {
          const bar = document.querySelector<HTMLElement>("[data-testid=reject-bar]");
          const visual = window.visualViewport;
          if (bar === null || visual === null) {
            return false;
          }
          return (
            bar.style.top === `${visual.offsetTop}px` &&
            bar.style.height === `${Math.round(visual.height)}px` &&
            bar.style.bottom === ""
          );
        },
        undefined,
        { timeout: 3000 },
      ),
    ),
    "reject sheet pins to the visual viewport (top + height, no bottom inset)",
  );
  await page.waitForTimeout(100);
  const withKeyboard = await rejectBarInVisualViewport(page);
  report(
    withKeyboard.ok,
    `reject sheet fills the visible band; Save + Not now stay tappable (${JSON.stringify(withKeyboard)})`,
  );
  // Paint the covered band so the shot shows what the keyboard would hide (visualViewport itself does not draw).
  await page.evaluate(
    ({ inset, offset }) => {
      const veil = document.createElement("div");
      veil.dataset.testid = "keyboard-veil";
      veil.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${inset + offset}px;background:#0a0a0a;z-index:60;pointer-events:none`;
      document.body.append(veil);
    },
    { inset: 280, offset: 40 },
  );
  await shot(page, "phone-reject-bar-keyboard");
  await page.evaluate(() => document.querySelector("[data-testid=keyboard-veil]")?.remove());
  await page.getByTestId("reject-bar-save").click();
  report(await appears(toast(page, /Reason saved/u)), "the reason is saved");
  // Keyboard closed: no leftover gap under the shell.
  await simulateKeyboard(page, 0);
  const frame = await frameOf(page);
  report(
    near(frame.appHeight, frame.innerHeight),
    `after the keyboard closes the shell still fills the viewport (${frame.appHeight} / ${frame.innerHeight})`,
  );
  await page.getByTestId("open-skipped").click();
  const row = page.getByTestId("skipped-row").first();
  report(await appears(row), "Skipped lists the card");
  report(
    (await row.getByTestId("rejection-status").getAttribute("data-status")) === "open",
    "Skipped: the reason is open",
  );
  const open = await agent("/api/agent/rejections");
  const mine = (open.rejections ?? []).filter(
    (rejection) => rejection.reason === "The hook is too abstract",
  );
  report(mine.length > 0, "the agent lists the open reason");
  await agent("/api/agent/rejections/settle", {
    ids: mine.map((rejection) => rejection.id),
    note: "prefer concrete hooks",
  });
  await page.keyboard.press("Escape");
  await page.getByTestId("skipped-sheet").waitFor({ state: "hidden" });
  await page.getByTestId("open-skipped").click();
  report(
    await appears(page.getByTestId("rejection-status").and(page.locator("[data-status=settled]"))),
    "Skipped: settled once the agent settles it",
  );
  await shot(page, "phone-skipped");
  await page.getByTestId("skipped-row").first().getByTestId("skipped-restore").click();
  report(await appears(toast(page, /is back in the feed/u)), "Restore says the card is back");
  await page.keyboard.press("Escape");
  await page.getByTestId("skipped-sheet").waitFor({ state: "hidden" });
  report((await frontId(page)) === skippedId, "the restored card is the front card");
};

const phoneUndoSkip = async (page: Page) => {
  const id = await frontId(page);
  await page.getByTestId("action-skip").click();
  const skipped = toast(page, "Skipped");
  report(await appears(skipped), "the Skip button skips");
  await skipped.getByRole("button", { name: "Undo" }).click();
  await page
    .getByTestId("reject-bar")
    .waitFor({ state: "hidden" })
    .catch(() => null);
  report(
    await succeeds(
      page.waitForFunction(
        (want) =>
          document.querySelector<HTMLElement>("[data-testid=card-front]")?.dataset.cardId === want,
        id,
        {
          timeout: 8000,
        },
      ),
    ),
    "Undo puts the skipped card back in front",
  );
};

/** The Activity tab a request shows under: Pending (failed, scheduled, waiting), In progress, or Done. */
const tabFor = (status: string) => {
  if (status === "done" || status === "posted") {
    return "done";
  }
  return status === "queued" || status === "failed" ? "pending" : "progress";
};

const openActivityRow = async (
  page: Page,
  filter: { kind: string; requestId?: string; status: string },
) => {
  if (!(await page.getByTestId("activity-sheet").isVisible())) {
    await page.getByTestId("open-activity").click();
  }
  await page.getByTestId(`activity-tab-${tabFor(filter.status)}`).click();
  const selector = `[data-testid=activity-row][data-kind=${filter.kind}][data-status=${filter.status}]${
    filter.requestId === undefined ? "" : `[data-request-id="${filter.requestId}"]`
  }`;
  const row = page.locator(selector).first();
  const shown = await appears(row, 10_000);
  if (shown) {
    await row.getByTestId("activity-open").click();
  }
  return shown && (await appears(page.getByTestId("detail-sheet")));
};

const closeDetail = async (page: Page) => {
  await page.keyboard.press("Escape");
  await page
    .getByTestId("detail-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);
};

const phoneRegeneration = async (page: Page) => {
  const target = seeded("c");
  report(await bringToFront(page, target), "the card to regenerate is in front");
  await page.getByTestId("action-edit").click();
  report(
    await appears(page.getByTestId("regenerate-sheet")),
    "Needs edits opens the regeneration sheet",
  );
  await page.getByTestId("regenerate-note").fill("Make it a trade-off matrix");
  await page.getByTestId("regenerate-submit").click();
  report(await appears(toast(page, /Sent back for regeneration/u)), "the edit request is sent");
  const pending = await agent("/api/agent/pending");
  const request = (pending.requests ?? []).find(
    (row) => row.payload.text === "Make it a trade-off matrix",
  );
  report(request !== undefined, "the agent sees the edit request");
  const requestId = request?.id ?? "";

  // Sent: the pending row opens the full, interactive details sheet.
  report(
    await openActivityRow(page, { kind: "edit", requestId, status: "queued" }),
    "Activity: the pending edit row opens its details",
  );
  report(
    (await page
      .getByTestId("detail-sheet")
      .getByTestId("regen-status")
      .getAttribute("data-status")) === "queued",
    "details: Sent",
  );
  const offered = await Promise.all(
    ["detail-post", "detail-regenerate", "detail-skip"].map(async (action) => ({
      action,
      visible: await page.getByTestId(action).isVisible(),
    })),
  );
  for (const { action, visible } of offered) {
    report(visible, `details of a pending row offer ${action}`);
  }
  await shot(page, "phone-detail-sent");
  await closeDetail(page);

  // In progress: the agent picks it up; the row and its details update live.
  await agent("/api/agent/claim", { id: requestId });
  await agent("/api/agent/heartbeat", { info: { e2e: RUN } });
  report(
    await openActivityRow(page, { kind: "edit", requestId, status: "claimed" }),
    "Activity: the in-progress row opens its details",
  );
  report(
    await appears(
      page.getByTestId("detail-sheet").locator("[data-testid=regen-status][data-status=claimed]"),
    ),
    "details: In progress, live",
  );
  await shot(page, "phone-detail-in-progress");
  await closeDetail(page);
  await page.keyboard.press("Escape");
  await page
    .getByTestId("activity-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);

  // Updated: the agent publishes a new version; the card returns to the top of the deck.
  const revised = DRAFTS.find((item) => item.id === target);
  await agent("/api/agent/items", {
    items: [
      { ...revised, caption: "Queues, workflows, actors: the trade-off matrix.", version: 2 },
    ],
  });
  report(
    await succeeds(
      page.waitForFunction(
        (want) =>
          document.querySelector<HTMLElement>("[data-testid=card-front]")?.dataset.cardId === want,
        target,
        {
          timeout: 10_000,
        },
      ),
    ),
    "Updated: the regenerated card is back at the top of the deck",
  );
  report(
    await appears(front(page).getByTestId("badge-updated")),
    "the revised card is tagged Updated",
  );
  report(await appears(toast(page, /is back, revised/u)), "a toast says it is back, revised");
  await shot(page, "phone-revised");

  // Done: the finished row still opens the interactive details sheet.
  report(
    await openActivityRow(page, { kind: "edit", requestId, status: "done" }),
    "Activity: the done edit row opens its details",
  );
  report(
    (await page.getByTestId("detail-where").getAttribute("data-where")) === "queue",
    "details: the revised card is in the swipe queue",
  );
  report(
    await appears(page.getByTestId("detail-caption")),
    "details: the attached caption is visible",
  );
  report(
    ((await page.getByTestId("detail-request").textContent()) ?? "").includes("Revised"),
    "details: edit history is labeled separately from post state",
  );
  await page.getByTestId("detail-post").click();
  report(
    await appears(page.getByTestId("post-sheet")),
    "details: Post or schedule opens the post sheet",
  );
  await page.keyboard.press("Escape");
  await page
    .getByTestId("post-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);
};

const phoneBatchPending = async (page: Page) => {
  await page.getByTestId("open-batch").click();
  report(await appears(page.getByTestId("batch-sheet")), "New batch opens");
  await page.getByTestId("batch-more").click();
  report(
    (await page.getByTestId("batch-count").textContent()) === "15",
    "the batch stepper goes 10 → 15",
  );
  await page.getByTestId("batch-topic").fill(`e2e batch ${RUN}`);
  await page.getByTestId("batch-submit").click();
  report(await appears(toast(page, "Batch requested")), "the batch is requested");
  report(
    await openActivityRow(page, { kind: "batch", status: "queued" }),
    "Activity: a pending batch row opens its details",
  );
  await page.getByTestId("detail-more").click();
  report(
    await appears(page.getByTestId("detail-cancel")),
    "details of a pending batch offer Cancel in their More menu",
  );
  await page.keyboard.press("Escape");
  await page.getByTestId("detail-cancel").waitFor({ state: "hidden" });
  await closeDetail(page);
};

const phonePostNow = async (page: Page) => {
  report(await bringToFront(page, seeded("d")), "the card to post now is in front");
  await page.getByTestId("action-post").click();
  await page.getByTestId("post-when-now").click();
  report(
    (await page.getByTestId("post-submit").textContent()) === "Post now",
    "Now: the button says Post now",
  );
  await page.getByTestId("post-submit").click();
  report(await appears(toast(page, /^Posting in \d+ s/u)), "Post now: a countdown toast with Undo");
  await page.waitForTimeout(8000);
  report(
    await openActivityRow(page, { kind: "post", status: "posted" }),
    "Activity: a posted row opens its details",
  );
  report(
    (await page.getByTestId("detail-where").getAttribute("data-where")) === "posted",
    "details: Posted",
  );
  report(
    ((await page.getByTestId("detail-caption").textContent()) ?? "").includes("Posted caption"),
    "details: the posted caption is labeled and visible",
  );
  await closeDetail(page);
  // The plan and the accounts sit at the top of Activity.
  await page.getByTestId("open-activity").click();
  const spacing = page.getByTestId("spacing-value");
  const before = (await spacing.textContent()) ?? "";
  const more = page.getByTestId("spacing-more");
  // A prior run may already sit at the max gap; step down once so More is enabled.
  if (!(await more.isEnabled())) {
    await page.getByTestId("spacing-less").click();
    await appears(toast(page, /Scheduled posts keep/u));
  }
  await more.click();
  report(
    await appears(toast(page, /Scheduled posts keep/u)),
    `the spacing stepper saves (was ${before})`,
  );
  report(
    await page.getByTestId("x-account").isVisible(),
    `Activity: X account row (${(await page.getByTestId("x-who").textContent()) ?? ""})`,
  );
  report(await page.getByTestId("push-row").isVisible(), "Activity: push row");
  await page.getByTestId("spacing-less").click();
  await page.keyboard.press("Escape");
  await page
    .getByTestId("activity-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);
};

const phoneThread = async (page: Page) => {
  report(await bringToFront(page, seeded("e")), "the card to make a thread from is in front");
  await page.getByTestId("make-thread").click();
  report(await appears(page.getByTestId("make-thread-sheet")), "Make a thread opens");
  await page.getByTestId("make-thread-option").nth(1).getByTestId("make-thread-check").click();
  await page.getByTestId("make-thread-submit").click();
  report(await appears(page.getByTestId("thread-sheet")), "the thread editor opens");
  report(
    (await page.getByTestId("thread-part").count()) === 2,
    "the thread editor shows both posts",
  );
  await page.getByTestId("thread-add-text").click();
  await page.getByTestId("thread-part-text").last().fill("And a closing text post.");
  report(
    await appears(page.locator("[data-testid=thread-saved][data-state=saved]")),
    "the thread saves as you type",
  );
  await page.getByTestId("thread-when-now").click();
  await page.getByTestId("thread-submit").click();
  report(
    await appears(toast(page, /^Posting 3 posts in/u)),
    "posting the thread shows its countdown",
  );
};

/** 375×667 (iPhone SE-sized): only the reject sheet + keyboard path (with offsetTop). */
const phoneRejectBarSmall = async (browser: Browser) => {
  const { context, page } = await signedIn(
    browser,
    { ...devices["iPhone SE"], viewport: { height: 667, width: 375 } },
    false,
  );
  await page.getByTestId("action-skip").click();
  report(await appears(page.getByTestId("reject-bar")), "375×667: the reason sheet asks why");
  await page
    .getByTestId("reject-bar-input")
    .fill("line one\nline two\nline three\ni dont get why this topic is important");
  await simulateKeyboard(page, 280, 40);
  report(
    await succeeds(
      page.waitForFunction(
        () => {
          const bar = document.querySelector<HTMLElement>("[data-testid=reject-bar]");
          return (
            bar !== null &&
            bar.style.top === "40px" &&
            bar.style.height === "347px" &&
            bar.style.bottom === ""
          );
        },
        undefined,
        { timeout: 3000 },
      ),
    ),
    "375×667: reject sheet pins to visual viewport with offsetTop",
  );
  await page.waitForTimeout(100);
  const withKeyboard = await rejectBarInVisualViewport(page);
  report(
    withKeyboard.ok,
    `375×667: sheet fills the band; Save + Not now stay tappable (${JSON.stringify(withKeyboard)})`,
  );
  await page.evaluate(
    ({ inset, offset }) => {
      const veil = document.createElement("div");
      veil.dataset.testid = "keyboard-veil";
      veil.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${inset + offset}px;background:#0a0a0a;z-index:60;pointer-events:none`;
      document.body.append(veil);
    },
    { inset: 280, offset: 40 },
  );
  await shot(page, "phone-reject-bar-keyboard-375");
  await page.evaluate(() => document.querySelector("[data-testid=keyboard-veil]")?.remove());
  await page.getByTestId("reject-bar-save").click();
  report(
    await appears(toast(page, /Reason saved/u)),
    "375×667: the reason is saved on the first tap",
  );
  await context.close();
};

const phone = async (browser: Browser) => {
  const { cdp, context, errors, page } = await signedIn(browser, { ...devices["iPhone 14"] }, true);
  await checkMeta(page);
  await checkFullScreen(page, "phone", true);
  await shot(page, "phone-front");
  report(await bringToFront(page, seeded("a")), "the caption-less draft comes to the front");
  report(
    await appears(front(page).getByTestId("caption-hint")),
    "a draft without a caption says so",
  );
  await phonePostSheet(page);
  await phoneDrawerDismiss(page, cdp);
  await phoneSkipAndReason(page, cdp);
  await phoneUndoSkip(page);
  await phoneRegeneration(page);
  await phoneBatchPending(page);
  await phonePostNow(page);
  await phoneThread(page);
  await checkFullScreen(page, "phone after the walk-through", true);
  report(
    errors.length === 0,
    `phone: no page errors${errors.length > 0 ? `: ${errors.join(" | ")}` : ""}`,
  );
  await context.close();
};

// ---- desktop ----

const desktop = async (browser: Browser) => {
  const { context, errors, page } = await signedIn(
    browser,
    { viewport: { height: 900, width: 1440 } },
    false,
  );
  await checkFullScreen(page, "desktop", false);
  const toggle = page.getByTestId("toggle-grid");
  report(await toggle.isVisible(), "desktop: the grid switch shows");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") {
    await toggle.click();
  }
  const tiles = page.getByTestId("grid-tile");
  await tiles.first().waitFor();
  const count = await tiles.count();
  report(count >= 2, `the grid shows ${count} tiles`);
  await tiles.nth(0).hover();
  await page.keyboard.press("ArrowRight");
  report(
    await appears(page.getByTestId("post-sheet").or(page.getByTestId("thread-sheet"))),
    "→ on a tile opens its sheet",
  );
  await page.keyboard.press("Escape");
  await page
    .getByTestId("post-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);
  await tiles.nth(0).hover();
  await page.keyboard.press("ArrowLeft");
  report(
    await succeeds(
      page.waitForFunction(
        (before) => document.querySelectorAll("[data-testid=grid-tile]").length === before - 1,
        count,
        {
          timeout: 5000,
        },
      ),
    ),
    "← skips the hovered tile",
  );
  await shot(page, "desktop-grid");
  await tiles.nth(0).getByRole("button", { name: "Open this card" }).click();
  const dialog = page.getByTestId("card-dialog");
  report(await appears(dialog), "a tile opens big in a dialog");
  await page.keyboard.press("Escape");
  report(await succeeds(dialog.waitFor({ state: "hidden" })), "Escape closes the big card");
  await page.getByTestId("open-activity").click();
  report(
    await appears(page.getByTestId("activity-sheet-scroll")),
    "desktop: Activity is a side sheet with a scroll area",
  );
  report(
    await appears(page.getByTestId("activity-tab-pending")),
    "Activity shows Pending / In progress / Done tabs",
  );
  report(await appears(page.getByTestId("x-avatar")), "the X account row shows an avatar");
  await page.keyboard.press("Escape");
  await page
    .getByTestId("activity-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => null);
  await toggle.click();
  report(await appears(front(page)), "back to the deck");
  report(
    errors.length === 0,
    `desktop: no page errors${errors.length > 0 ? `: ${errors.join(" | ")}` : ""}`,
  );
  await context.close();
};

const seed = await agent("/api/agent/items", { items: DRAFTS });
report(seed.added === DRAFTS.length, `the agent seeded ${DRAFTS.length} drafts`);
const browser = await chromium.launch(
  process.env.CHROMIUM === undefined ? {} : { executablePath: process.env.CHROMIUM },
);
await phoneRejectBarSmall(browser);
await phone(browser);
await desktop(browser);
await browser.close();
process.stdout.write(failed > 0 ? `${failed} failed\n` : "all passed\n");
process.exitCode = failed > 0 ? 1 : 0;
