// Every phone sheet, measured on iPhone-sized screens in WebKit and Chromium. With the keyboard closed and open, each
// sheet must fill exactly the part of the page the owner can see, clear the status bar and the home indicator, and
// keep its text field and main button whole and tappable. Nothing is posted: start the app as for ui.ts, then
//
//   npx playwright-core install webkit
//   BASE_URL=http://localhost:3000 OWNER_PASSCODE=... AGENT_TOKEN=... CHROMIUM=/path/to/chrome-headless-shell \
//   node tests/e2e/sheets.ts
//
// SHOTS=/some/dir saves a screenshot of each sheet, closed and with the keyboard.
import * as Schema from "effect/Schema";
import { chromium, devices, webkit } from "playwright-core";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright-core";
import {
  agent,
  appears,
  BASE,
  finish,
  PASSCODE,
  report,
  shot,
  simulateKeyboard,
  succeeds,
} from "./support.ts";

const RUN = Date.now().toString(36);

interface Insets {
  readonly bottom: number;
  readonly top: number;
}

interface Profile {
  readonly browser: Browser;
  /** env(safe-area-inset-*), which only Chromium can emulate. */
  readonly insets: Insets;
  readonly keyboard: number;
  readonly name: string;
  readonly options: BrowserContextOptions;
  /** Installed on the home screen (`navigator.standalone`). */
  readonly standalone: boolean;
}

interface SheetCheck {
  readonly action?: string;
  readonly field?: string;
  /** The field and button sit in the scrolling body: they need only be in view while the owner types. */
  readonly inline?: boolean;
  readonly sheet: string;
  /** Typed first where an empty field disables the main button. */
  readonly text?: string;
}

/** What is wrong with the sheet's own box: it must be the visible band, edge to edge, with its title in the clear. */
const boxProblems = (page: Page, sheet: string, topInset: number) =>
  page.evaluate(
    ({ inset, testId }) => {
      const visual = window.visualViewport;
      const root = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (visual === null || root === null) {
        return ["the sheet is missing"];
      }
      const top = visual.offsetTop;
      const bottom = top + visual.height;
      const problems: string[] = [];
      const box = root.getBoundingClientRect();
      const off = [box.top - top, box.bottom - bottom, box.left, box.width - window.innerWidth];
      if (off.some((distance) => Math.abs(distance) > 1)) {
        problems.push(
          `sheet ${Math.round(box.top)}–${Math.round(box.bottom)}, visible ${top}–${bottom}`,
        );
      }
      // iOS can leave a strip under the page unpainted; it shows the root colour, so the sheet must match it.
      const colour = getComputedStyle(root).backgroundColor;
      if (colour !== getComputedStyle(document.documentElement).backgroundColor) {
        problems.push(`the sheet's ${colour} would show an edge against the page`);
      }
      const title = root.querySelector("h2")?.getBoundingClientRect();
      if (title !== undefined && title.top < top + inset) {
        problems.push("the title is under the status bar");
      }
      return problems;
    },
    { inset: topInset, testId: sheet },
  );

/** What is wrong with a field or button: whole, in the clear, on top, and with this much air under it. */
const controlProblems = (page: Page, control: string | undefined, insets: Insets, air: number) =>
  page.evaluate(
    ({ bottomInset, space, testId, topInset }) => {
      if (testId === undefined) {
        return [];
      }
      const visual = window.visualViewport;
      const node = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (visual === null || node === null) {
        return [`${testId} is missing`];
      }
      const end = visual.offsetTop + visual.height;
      const top = visual.offsetTop + topInset;
      // An open keyboard covers the home indicator.
      const bottom = end - (window.innerHeight - end > 1 ? 0 : bottomInset);
      const box = node.getBoundingClientRect();
      const x = box.left + box.width / 2;
      // The first and last pixel rows too: a scroller, the keyboard or another layer may cut them off.
      const whole = [box.top + 2, box.top + box.height / 2, box.bottom - 2].every((y) =>
        node.contains(document.elementFromPoint(x, y)),
      );
      return box.top >= top && box.bottom + space <= bottom && whole
        ? []
        : [
            `${testId} is cut off or too low (${Math.round(box.top)}–${Math.round(box.bottom)} in ${top}–${bottom})`,
          ];
    },
    { bottomInset: insets.bottom, space: air, testId: control, topInset: insets.top },
  );

/** The least space under a main button, in pixels. */
const AIR = 10;

const measure = async (page: Page, { action, field, sheet }: SheetCheck, insets: Insets) => {
  const found = await Promise.all([
    boxProblems(page, sheet, insets.top),
    controlProblems(page, field, insets, 0),
    controlProblems(page, action, insets, AIR),
  ]);
  return found.flat();
};

/** Nothing moves any more: no running animation (a toast sliding in) and the same sheet box on three frames in a row. */
const settled = (page: Page, testId: string) =>
  page.evaluate(async (id) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which sees no outer scope
    const frame = () =>
      // oxlint-disable-next-line promise/avoid-new -- requestAnimationFrame has no promise form
      new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    let last = "";
    let same = 0;
    const until = performance.now() + 3000;
    while (same < 3 && performance.now() < until) {
      // oxlint-disable-next-line no-await-in-loop -- frames come one after the other
      await frame();
      const box = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
      const now = `${box?.top} ${box?.height}`;
      const moving = document
        .getAnimations()
        .some((item) => item.playState === "running" && item.effect?.getTiming().iterations === 1);
      same = now === last && !moving ? same + 1 : 0;
      last = now;
    }
  }, testId);

/** Paint over what the keyboard covers and what iOS panned off the top, so a shot shows only what the owner sees. */
const veiled = async (page: Page, keyboard: number, name: string) => {
  await page.evaluate((height) => {
    const veil = document.createElement("div");
    veil.dataset.testid = "keyboard-veil";
    veil.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${height}px;background:#3a3a3c;z-index:99`;
    document.body.append(veil);
  }, keyboard);
  await shot(page, name);
  await page.evaluate(() => document.querySelector("[data-testid=keyboard-veil]")?.remove());
};

/** iOS moves the visible band down by this much when it brings a focused field into view. */
const PAN = 60;

const checkSheet = async (page: Page, profile: Profile, check: SheetCheck) => {
  const label = `${profile.name}: ${check.sheet}`;
  const shown = await appears(page.getByTestId(check.sheet));
  report(shown, `${label} opens`);
  if (!shown) {
    return;
  }
  await settled(page, check.sheet);
  if (check.field !== undefined && check.text !== undefined) {
    await page.getByTestId(check.field).fill(check.text);
  }
  const closed = await measure(
    page,
    check.inline === true ? { sheet: check.sheet } : check,
    profile.insets,
  );
  report(closed.length === 0, `${label}, keyboard closed ${closed.join("; ")}`);
  await shot(page, `${profile.name}-${check.sheet}`);
  if (check.field === undefined) {
    return;
  }
  await page.getByTestId(check.field).focus();
  await simulateKeyboard(page, profile.keyboard - PAN, PAN);
  await settled(page, check.sheet);
  const open = await measure(page, check, profile.insets);
  report(open.length === 0, `${label}, keyboard open ${open.join("; ")}`);
  await veiled(page, profile.keyboard - PAN, `${profile.name}-${check.sheet}-keyboard`);
  await simulateKeyboard(page, 0);
  await settled(page, check.sheet);
  const after = await measure(page, check, profile.insets);
  report(after.length === 0, `${label}, keyboard closed again ${after.join("; ")}`);
};

const close = async (page: Page, sheet: string) => {
  const button = page.getByTestId(`${sheet}-close`);
  await button.click();
  report(
    await succeeds(page.getByTestId(sheet).waitFor({ state: "detached", timeout: 5000 })),
    `${sheet} closes`,
  );
};

/** Press Later until one of this run's drafts is in front (threads and older cards have other sheets and buttons). */
const ownCard = async (page: Page, tries = 40): Promise<void> => {
  const front = page.getByTestId("card-front");
  const id = (await front.getAttribute("data-card-id")) ?? "";
  if (id.startsWith(RUN) || tries === 0) {
    return;
  }
  await page.getByTestId("action-later").click();
  await succeeds(
    page.waitForFunction(
      (before) =>
        document.querySelector<HTMLElement>("[data-testid=card-front]")?.dataset.cardId !== before,
      id,
      { timeout: 5000 },
    ),
  );
  await ownCard(page, tries - 1);
};

/** The next card to work on, with no toast from the last step still over the sheet it opens. */
const nextCard = async (page: Page) => {
  await ownCard(page);
  await page.waitForFunction(() => document.querySelector("[data-sonner-toast]") === null);
};

interface Seeded {
  readonly cookies: Parameters<BrowserContext["addCookies"]>[0];
  readonly handoffId: string;
}

/** A signed-in phone on the deck, one of this run's cards in front. */
const openPhone = async (profile: Profile, { cookies }: Seeded) => {
  const context = await profile.browser.newContext(profile.options);
  context.setDefaultTimeout(10_000);
  await context.addCookies(cookies);
  if (profile.standalone) {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { get: () => true });
    });
  }
  const page = await context.newPage();
  if (profile.insets.top > 0) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { ...profile.insets, left: 0, right: 0 },
    });
  }
  await page.goto(`${BASE}/`);
  report(await appears(page.getByTestId("card-front"), 15_000), `${profile.name}: signed in`);
  await nextCard(page);
  return page;
};

/** Every sheet that leaves the deck's order alone but for one skip: the phones can do these at the same time. */
const walk = async (page: Page, profile: Profile, handoffId: string) => {
  const bar = [
    ...(await boxProblems(page, "app-shell", 0)),
    ...(await controlProblems(page, "action-post", profile.insets, AIR)),
  ];
  report(bar.length === 0, `${profile.name}: the thumb bar is whole ${bar.join("; ")}`);

  await nextCard(page);
  await page.getByTestId("action-edit").click();
  await checkSheet(page, profile, {
    action: "regenerate-submit",
    field: "regenerate-note",
    sheet: "regenerate-sheet",
    text: "Make it a before/after diagram",
  });
  await close(page, "regenerate-sheet");

  await page.getByTestId("open-batch").click();
  await checkSheet(page, profile, {
    action: "batch-submit",
    field: "batch-topic",
    sheet: "batch-sheet",
  });
  await close(page, "batch-sheet");

  await nextCard(page);
  await page.getByTestId("action-post").click();
  await checkSheet(page, profile, {
    action: "post-submit",
    field: "post-caption",
    sheet: "post-sheet",
  });
  // The quote link sits below the fold once the keyboard is up.
  await checkSheet(page, profile, {
    action: "post-submit",
    field: "post-quote",
    inline: true,
    sheet: "post-sheet",
  });
  await close(page, "post-sheet");

  await page.getByTestId("open-activity").click();
  await checkSheet(page, profile, { sheet: "activity-sheet" });
  await page.getByTestId("activity-tab-pending").click();
  await page.getByTestId("activity-open").first().click();
  await checkSheet(page, profile, { sheet: "detail-sheet" });
  await close(page, "detail-sheet");

  await nextCard(page);
  await page.getByTestId("action-skip").click();
  await checkSheet(page, profile, {
    action: "reject-bar-save",
    field: "reject-bar-input",
    sheet: "reject-bar",
  });
  await page.getByTestId("reject-bar").getByRole("button", { name: "Not now" }).click();

  await page.getByTestId("open-skipped").click();
  await page.getByTestId("skipped-reason").last().click();
  await checkSheet(page, profile, {
    action: "skipped-reason-form-save",
    field: "skipped-reason-form-input",
    inline: true,
    sheet: "skipped-sheet",
  });
  await close(page, "skipped-sheet");

  await page.goto(`${BASE}/?handoff=${handoffId}`);
  await page.getByRole("button", { name: "Mark as posted…" }).click();
  await checkSheet(page, profile, {
    action: "handoff-mark-posted",
    field: "handoff-tweet-url",
    inline: true,
    sheet: "handoff-sheet",
  });
};

/** Make a thread, edit it and delete it again. The new thread takes the front of every deck, so one phone at a time. */
const walkThread = async (page: Page, profile: Profile) => {
  await page.goto(`${BASE}/`);
  await nextCard(page);
  await page.getByTestId("make-thread").click();
  await checkSheet(page, profile, { action: "make-thread-submit", sheet: "make-thread-sheet" });
  await page.getByTestId("make-thread-option").nth(1).getByTestId("make-thread-check").click();
  await page.getByTestId("make-thread-submit").click();
  await appears(page.getByTestId("thread-part-text"));
  await checkSheet(page, profile, {
    action: "thread-submit",
    field: "thread-title",
    sheet: "thread-sheet",
  });
  await page.getByTestId("thread-delete").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete thread" }).click();
  report(
    await succeeds(page.getByTestId("thread-sheet").waitFor({ state: "detached" })),
    "the thread is deleted",
  );
};

// ---- the data the sheets need: cards, a few skips and a scheduled quote post ----

const draft = (index: number) => ({
  alts: ["Sharding is a routing problem.", "Your queue is a database you forgot to index."],
  batch: RUN,
  caption: `Draft ${index}`,
  id: `${RUN}-${index}`,
  kind: "text",
  num: 200 + index,
  numbers: "Before/after diagram of entity routing",
  title: `Sheet check ${index}`,
  version: 1,
});

const decodeDecision = Schema.decodeUnknownSync(Schema.Struct({ requestId: Schema.String }));

/** Decide as the owner over HTTP: skip most of the cards, schedule one quote post for tomorrow. */
const seed = async (browser: Browser): Promise<Seeded> => {
  await agent("/api/agent/items", {
    items: Array.from({ length: 20 }, (_, index) => draft(index)),
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByTestId("passcode").fill(PASSCODE);
  await page.getByTestId("sign-in").click();
  await page.waitForURL(`${BASE}/`);
  const decide = async (data: Record<string, string>) => {
    const reply = await context.request.post(`${BASE}/api/decide`, { data });
    const body: unknown = await reply.json();
    return body;
  };
  await Promise.all(
    Array.from({ length: 8 }, (_, index) => decide({ action: "pass", id: `${RUN}-${index}` })),
  );
  const quote = decodeDecision(
    await decide({
      action: "post",
      caption: "Worth a read",
      id: `${RUN}-8`,
      quoteUrl: "https://x.com/someone/status/1234567890",
      scheduleAt: new Date(Date.now() + 86_400_000).toISOString(),
      when: "at",
    }),
  );
  // Safari drops a Secure cookie on plain http, localhost included; Chromium keeps it.
  const kept = await context.cookies();
  const cookies = kept.map((cookie) => ({ ...cookie, secure: false }));
  await context.close();
  return { cookies, handoffId: quote.requestId };
};

const [chrome, safari] = await Promise.all([
  chromium.launch(
    process.env.CHROMIUM === undefined ? {} : { executablePath: process.env.CHROMIUM },
  ),
  webkit.launch(),
]);
const seeded = await seed(chrome);
const iphone = devices["iPhone 14"];
const profiles: readonly Profile[] = [
  {
    browser: safari,
    insets: { bottom: 0, top: 0 },
    keyboard: 336,
    name: "webkit-390x844",
    options: { ...iphone, viewport: { height: 844, width: 390 } },
    standalone: false,
  },
  {
    browser: chrome,
    insets: { bottom: 34, top: 47 },
    keyboard: 336,
    name: "notch-390x844",
    options: { ...iphone, viewport: { height: 844, width: 390 } },
    standalone: true,
  },
  {
    // The home-screen app on an iPhone Pro, whose page iOS makes a status bar shorter than the 874 px screen.
    browser: chrome,
    insets: { bottom: 34, top: 62 },
    keyboard: 336,
    name: "short-page-402x812",
    options: {
      ...iphone,
      screen: { height: 874, width: 402 },
      viewport: { height: 812, width: 402 },
    },
    standalone: true,
  },
  {
    browser: safari,
    insets: { bottom: 0, top: 0 },
    keyboard: 260,
    name: "webkit-375x667",
    options: { ...devices["iPhone SE"], viewport: { height: 667, width: 375 } },
    standalone: false,
  },
];
/** Report a walk that threw instead of ending the run. */
const guarded = async (profile: Profile, steps: () => Promise<void>) => {
  try {
    await steps();
  } catch (error) {
    report(false, `${profile.name}: stopped early: ${String(error)}`);
  }
};
const phones = await Promise.all(
  profiles.map(async (profile) => ({ page: await openPhone(profile, seeded), profile })),
);
await Promise.all(
  phones.map(({ page, profile }) => guarded(profile, () => walk(page, profile, seeded.handoffId))),
);
for (const { page, profile } of phones) {
  // oxlint-disable-next-line no-await-in-loop -- one phone at a time, see walkThread
  await guarded(profile, () => walkThread(page, profile));
}
await Promise.all([chrome.close(), safari.close()]);
finish();
