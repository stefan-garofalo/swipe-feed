// The swipe feed: the card stack, the desktop grid, swipes and keys, and live updates from Convex. Sheets and other
// features live in their own modules; they share state through `app` (app.ts).
import { initAccount, showX } from "./account";
import { initActivity } from "./activity";
import { attempt, createApp } from "./app";
import type { App } from "./app";
import { bindQuoteLinks, cardHtml, threadCardHtml, tileHtml, tileKey } from "./cards";
import { initCompose } from "./compose";
import { initDetail } from "./detail";
import { $, $$, ago, errorText, playVideo, store } from "./dom";
import { connectLive } from "./live";
import type { Live, LiveFeed } from "./live";
import { createSlots, initPost } from "./post";
import { initSkipped } from "./skipped";
import { initThreads } from "./threads";
import { asCard } from "./types";
import type { Card, FeedSnapshot, FeedStatus } from "./types";
import { guardFullScreen } from "./viewport";

const HANDLED_MS = 20_000;
const SWIPE_PX = 70;
const LATER_PX = 80;

/** The same card at the same version and regeneration status: nothing on screen needs redrawing. */
const sameState = (left: Card | undefined, right: Card | undefined) =>
  left?.id === right?.id &&
  left?.version === right?.version &&
  left?.regen?.status === right?.regen?.status;

const lateBy = (iso: string | null | undefined, minutes: number) =>
  Boolean(iso) && Date.now() - new Date(iso ?? "").getTime() > minutes * 60_000;

/** Warn only when something is actually waiting on a part that hasn't checked in. */
const showStatus = (app: App, status: FeedStatus) => {
  const warnings: string[] = [];
  if (lateBy(status.dueSince, 20) && (!status.publisher || lateBy(status.publisher.at, 20))) {
    warnings.push(
      `Posts are waiting: the publisher last ran ${status.publisher ? ago(status.publisher.at) : "never"}. Check the cron job and CRON_SECRET.`,
    );
  }
  const { x } = app;
  if (x && !x.dryRun && !x.connected && status.dueSince) {
    warnings.push(
      x.needsReconnect
        ? "Posts are waiting: X needs reconnecting. Tap Reconnect X."
        : "Posts are waiting: connect your X account. Tap Connect X.",
    );
  }
  if (x?.connected && !x.canUploadMedia) {
    warnings.push(
      "X is connected without media upload access. Tap Reconnect X so card images can attach.",
    );
  }
  if (
    lateBy(status.waitingSince, 10) &&
    !status.webhook &&
    (!status.agent || lateBy(status.agent.at, 10))
  ) {
    warnings.push(
      status.agent
        ? `Your agent last checked in ${ago(status.agent.at)}. Edit and batch requests wait until it's back.`
        : "Your agent has not checked in yet. Edit and batch requests wait for it.",
    );
  }
  $("#actDot").hidden = !status.open;
  $("#actDot").classList.toggle("bad", status.failed > 0);
  $("#warn").style.display = warnings.length ? "block" : "none";
  $("#warn").textContent = warnings.join(" ");
};

const isEditableTarget = (element: Element | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/u.test(element.tagName));

export const startFeed = (): (() => void) => {
  const controller = new AbortController();
  const { signal } = controller;
  const app = createApp(signal);
  const releaseViewport = guardFullScreen(signal);
  const wide = matchMedia("(min-width: 900px)");
  let live: Live | null = null;
  let liveConnected = false;
  let latest: FeedSnapshot | null = null;
  let feedSig: string | null = null;
  let merging = false;
  let gridPref = store.get("feed.view") === "grid";
  let focusId: string | null = null;
  let focusBack: { card: Card; index: number } | null = null;
  let pickBack: { card: Card; index: number } | null = null;
  let hoverTile: HTMLElement | null = null;
  const regenIds = new Set<string>();
  // the card each swipe card and grid tile shows
  const cardOf = new WeakMap<Element, Card>();

  const slots = createSlots(app);
  const skipped = initSkipped(app);
  const compose = initCompose(app);
  const post = initPost(app, slots);
  const threads = initThreads(app, slots, (thread) => {
    compose.openEdit(thread);
  });
  const activity = initActivity(app, slots, () => (liveConnected ? live : null));
  const detail = initDetail(app, () => (liveConnected ? live : null));
  initAccount(app);

  const { openSheet } = app;
  app.openSheet = (id) => {
    if (id !== "#shReject") {
      skipped.hideBar();
    }
    openSheet(id);
  };
  const { closeSheet } = app;
  app.closeSheet = (keepCard) => {
    if (app.sheet === "#shAct") {
      activity.close();
    }
    if (app.sheet === "#shDetail") {
      detail.close();
    }
    closeSheet(keepCard);
  };

  const gridOn = () => wide.matches && gridPref && !focusId;
  const midAction = () =>
    app.busy || Boolean(app.sheet) || Boolean(app.current?.classList.contains("drag"));
  const batchCount = (card: Card) =>
    card.batch ? app.items.filter((item) => !item.thread && item.batch === card.batch).length : 0;

  // ---------- swipe ----------
  const snapBack = () => {
    const back = pickBack;
    pickBack = null;
    if (back && app.items[app.idx] === back.card) {
      app.items.splice(app.idx, 1);
      app.items.splice(Math.min(back.index, app.items.length), 0, back.card);
    }
    if (!app.current) {
      return;
    }
    app.current.style.transform = "";
    for (const stamp of $$(".stamp", app.current)) {
      stamp.style.opacity = "0";
    }
  };

  const attachDrag = (element: HTMLElement) => {
    // horizontal = skip/post; vertical drag that began on the media = Later. Text still scrolls.
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let dy = 0;
    let active = false;
    let horizontal: boolean | null = null;
    let up = false;
    let inMedia = false;
    let pointer = -1;
    const stamp = (selector: string) => $(selector, element);
    element.addEventListener(
      "pointerdown",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        // No mouse swiping on desktop: a click-drag is text selection; use the buttons or arrow keys.
        if (target?.closest("button,a,.more,.regen") || event.pointerType === "mouse") {
          return;
        }
        x0 = event.clientX;
        y0 = event.clientY;
        dx = 0;
        dy = 0;
        active = true;
        horizontal = null;
        up = false;
        pointer = event.pointerId;
        inMedia = Boolean(target?.closest(".media"));
      },
      { signal },
    );
    element.addEventListener(
      "pointermove",
      (event) => {
        if (!active || event.pointerId !== pointer) {
          return;
        }
        const moveX = event.clientX - x0;
        const moveY = event.clientY - y0;
        if (horizontal === null && Math.hypot(moveX, moveY) > 8) {
          horizontal = Math.abs(moveX) > Math.abs(moveY);
          up = !horizontal && inMedia && moveY < 0;
          if (horizontal || up) {
            try {
              element.setPointerCapture(pointer);
            } catch {
              // the pointer is already gone (a synthetic or cancelled touch): the drag still works without capture
            }
            element.classList.add("drag");
          }
        }
        if (up) {
          dy = Math.min(0, moveY);
          element.style.transform = `translateY(${dy}px)`;
          stamp(".stamp.u").style.opacity = String(Math.max(0, Math.min(1, -dy / LATER_PX)));
          return;
        }
        if (!horizontal) {
          return;
        }
        dx = moveX;
        element.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
        stamp(".stamp.r").style.opacity = String(Math.max(0, Math.min(1, dx / SWIPE_PX)));
        stamp(".stamp.l").style.opacity = String(Math.max(0, Math.min(1, -dx / SWIPE_PX)));
      },
      { signal },
    );
    const end = () => {
      if (!active) {
        return;
      }
      active = false;
      element.classList.remove("drag");
      if (up) {
        if (dy < -LATER_PX) {
          app.actions.later();
        } else {
          snapBack();
        }
        return;
      }
      if (!horizontal) {
        return;
      }
      if (dx > SWIPE_PX) {
        app.actions.openPost();
      } else if (dx < -SWIPE_PX) {
        app.actions.skip();
      } else {
        snapBack();
      }
    };
    element.addEventListener("pointerup", end, { signal });
    element.addEventListener("pointercancel", end, { signal });
  };

  // ---------- cards ----------
  const cancelRegen = async (card: Card) => {
    await attempt(app, async () => {
      await (card.thread && card.regen
        ? app.api("/api/request", { action: "cancel", id: card.regen.requestId })
        : app.api("/api/decide", { action: "undo", id: card.id }));
      card.regen = null;
      app.toast("Regeneration canceled. The card is a draft again");
      app.view.render();
    });
  };

  const cardElement = (card: Card) => {
    const element = document.createElement("div");
    element.className = `card${card.thread ? " th" : ""}${card.regen ? " is-regen" : ""}`;
    element.innerHTML = card.thread ? threadCardHtml(card) : cardHtml(card);
    cardOf.set(element, card);
    bindQuoteLinks(element, signal);
    const video = element.querySelector("video");
    element.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const button = target?.closest<HTMLElement>("button");
        if (!button) {
          return;
        }
        event.stopPropagation();
        if (button.classList.contains("thopen")) {
          threads.openThread(card);
        } else if (button.classList.contains("mk")) {
          threads.makeThread(card);
        } else if (button.classList.contains("mb")) {
          element.querySelector(".more")?.classList.toggle("on");
        } else if (button.classList.contains("snd") && video) {
          video.muted = !video.muted;
          button.style.opacity = video.muted ? "1" : ".5";
        } else if (button.dataset.rg === "guide") {
          compose.openEdit(card.thread ? card : null, card.regen?.note ?? "");
        } else if (button.dataset.rg === "cancel") {
          void cancelRegen(card);
        }
      },
      { signal },
    );
    return element;
  };

  // ---------- grid view (desktop) ----------
  // Every card as a tile with the same four actions. A tile's card is moved to the front of the queue (pick) and put
  // back if the sheet is cancelled. Clicking a tile's media opens that card big.
  const pick = (card: Card) => {
    const index = app.items.indexOf(card);
    if (index < app.idx) {
      return false;
    }
    pickBack = index === app.idx ? null : { card, index };
    if (index !== app.idx) {
      app.items.splice(index, 1);
      app.items.splice(app.idx, 0, card);
    }
    return true;
  };

  /** Open a grid tile's card big, as the front card; Back (or Escape) returns to the grid. */
  const openBig = (card: Card) => {
    const index = app.items.indexOf(card);
    if (index < app.idx) {
      return;
    }
    app.items.splice(index, 1);
    app.items.splice(app.idx, 0, card);
    pickBack = null;
    focusBack = { card, index };
    focusId = card.id;
    app.view.render();
  };

  const tileElement = (card: Card, key: string) => {
    const tile = document.createElement("div");
    tile.className = `tile${card.regen ? " is-regen" : ""}`;
    tile.dataset.k = key;
    tile.innerHTML = tileHtml(card);
    cardOf.set(tile, card);
    const video = tile.querySelector("video");
    tile.addEventListener(
      "mouseenter",
      () => {
        hoverTile = tile;
        void playVideo(video);
      },
      { signal },
    );
    tile.addEventListener(
      "mouseleave",
      () => {
        if (hoverTile === tile) {
          hoverTile = null;
        }
        video?.pause();
      },
      { signal },
    );
    tile.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const current = cardOf.get(tile);
        if (!target || !current || app.busy) {
          return;
        }
        const run = new Map([
          ["edit", app.actions.openEdit],
          ["later", app.actions.later],
          ["post", app.actions.openPost],
          ["skip", app.actions.skip],
        ]);
        const action = target.closest<HTMLElement>("[data-a]")?.dataset.a;
        if (target.closest(".tmed")) {
          openBig(current);
        } else if (target.closest(".mk")) {
          threads.makeThread(current);
        } else if (action && pick(current)) {
          run.get(action)?.();
        }
      },
      { signal },
    );
    bindQuoteLinks(tile, signal);
    return tile;
  };

  const renderGrid = () => {
    for (const card of $$(".card")) {
      card.remove();
    }
    app.current = null;
    const list = app.items.slice(app.idx);
    const box = $("#grid");
    $("#n").textContent = list.length ? String(list.length) : "";
    $("#empty").style.display = list.length ? "none" : "flex";
    $("#hint").hidden = true;
    const have = new Map<string, HTMLElement>();
    for (const tile of box.children) {
      if (tile instanceof HTMLElement) {
        have.set(tile.dataset.k ?? "", tile);
      }
    }
    let previous: Element | null = null;
    for (const card of list) {
      const key = tileKey(card, batchCount(card));
      let tile = have.get(key);
      if (tile) {
        have.delete(key);
      } else {
        tile = tileElement(card, key);
      }
      cardOf.set(tile, card);
      tile.classList.remove("gone");
      const at: ChildNode | null = previous ? previous.nextSibling : box.firstChild;
      if (!at) {
        box.append(tile);
      } else if (tile !== at) {
        at.before(tile);
      }
      previous = tile;
    }
    for (const tile of have.values()) {
      tile.remove();
    }
  };

  const showView = () => {
    const grid = gridOn();
    document.body.classList.toggle("grid", grid);
    $("#bView").classList.toggle("on", wide.matches && gridPref);
    $("#bView").setAttribute("aria-pressed", String(wide.matches && gridPref));
    $("#bBack").classList.toggle("on", Boolean(focusId) && wide.matches && gridPref);
    if (!grid) {
      $("#grid").innerHTML = "";
    }
    return grid;
  };

  const counterText = (left: number) => {
    const waiting = app.items.slice(app.idx).filter((card) => card.regen).length;
    if (!left) {
      return "";
    }
    return waiting ? `${left - waiting} · ${waiting} in rework` : String(left);
  };

  /** The next card, drawn behind the front one. */
  const addBack = (next: Card) => {
    const back = cardElement(next);
    back.classList.add("back");
    $("#stack").prepend(back);
  };

  const render = () => {
    if (showView()) {
      renderGrid();
      return;
    }
    for (const card of $$(".card")) {
      card.remove();
    }
    const left = app.items.length - app.idx;
    $("#n").textContent = counterText(left);
    $("#empty").style.display = left ? "none" : "flex";
    $("#acts").style.visibility = left ? "visible" : "hidden";
    $("#hint").hidden = !left || store.get("feed.hint") === "1";
    app.current = null;
    const front = app.items[app.idx];
    if (!front) {
      return;
    }
    const next = app.items[app.idx + 1];
    if (next) {
      addBack(next);
    }
    app.current = cardElement(front);
    $("#stack").append(app.current);
    void playVideo(app.current.querySelector("video"));
    attachDrag(app.current);
  };

  const exitBig = () => {
    if (!focusId) {
      return;
    }
    const back = focusBack;
    focusId = null;
    focusBack = null;
    if (back && app.items[app.idx] === back.card) {
      app.items.splice(app.idx, 1);
      app.items.splice(Math.min(back.index, app.items.length), 0, back.card);
    }
    render();
  };

  /** Bring a card to the front of the queue (an Activity row or a details sheet asked for it). */
  const front = (card: Card) => {
    const known = app.items.find((item) => item.id === card.id) ?? card;
    app.items = app.items.filter((item) => item !== known);
    app.items.splice(app.idx, 0, known);
    app.handled.delete(known.id);
    if (wide.matches && gridPref) {
      focusId = known.id;
      focusBack = null;
    }
    render();
  };

  const advance = (direction: number | "up") => {
    const card = app.items[app.idx];
    if (gridOn()) {
      // grid: the tile fades out, then the grid closes up
      if (!card) {
        return;
      }
      const tile = [...$("#grid").children].find((item) => cardOf.get(item) === card);
      tile?.classList.add("gone");
      app.handled.set(card.id, Date.now());
      pickBack = null;
      app.busy = true;
      app.idx += 1;
      app.timers.push(
        window.setTimeout(() => {
          app.busy = false;
          render();
          if (app.wantMerge) {
            app.view.mergeLatest();
          }
        }, 190),
      );
      return;
    }
    const element = app.current;
    if (!element) {
      return;
    }
    element.style.transform =
      direction === "up"
        ? "translateY(-115%)"
        : `translateX(${direction * 130}%) rotate(${direction * 18}deg)`;
    element.style.opacity = "0";
    store.set("feed.hint", "1");
    if (card) {
      app.handled.set(card.id, Date.now());
    }
    // a card opened big from the grid goes back to the grid once it's dealt with
    app.busy = true;
    app.idx += 1;
    app.timers.push(
      window.setTimeout(() => {
        app.busy = false;
        focusId = null;
        focusBack = null;
        render();
        if (app.wantMerge) {
          app.view.mergeLatest();
        }
      }, 230),
    );
  };

  // ---------- live updates ----------
  // New, regenerated and re-rendered cards appear without a reload. The front card stays put; merges wait during a drag,
  // a swipe or an open sheet.
  const announceRevisions = (items: Card[]) => {
    for (const card of items) {
      if (regenIds.has(card.id) && !card.regen && card.edited) {
        app.toast(`#${card.num ?? ""} is back, revised`, null, 3500);
      }
    }
    regenIds.clear();
    for (const card of items) {
      if (card.regen) {
        regenIds.add(card.id);
      }
    }
  };

  const apply = (snapshot: FeedSnapshot) => {
    if (snapshot.captionMax && snapshot.captionMax > 0) {
      app.captionMax = snapshot.captionMax;
    }
    if (snapshot.blobAccess) {
      app.blobAccess = snapshot.blobAccess;
    }
    if (snapshot.x) {
      showX(app, snapshot.x);
    } else if (snapshot.xAccount && app.x) {
      showX(app, { ...app.x, ...snapshot.xAccount });
    }
    if (snapshot.schedule) {
      app.sched = snapshot.schedule;
      app.tz = snapshot.schedule.timeZone ?? app.tz;
      if (!app.spacingDirty && snapshot.schedule.spacingMin) {
        app.spacing = snapshot.schedule.spacingMin;
      }
      $("#dry").hidden = !snapshot.schedule.dryRun;
      activity.showSpacing();
    }
    showStatus(app, snapshot);
  };

  const pruneHandled = () => {
    const now = Date.now();
    for (const [id, at] of app.handled) {
      if (now - at > HANDLED_MS) {
        app.handled.delete(id);
      }
    }
  };

  /** Put the snapshot's cards in the queue, keeping the front card where it is. */
  const mergeItems = (snapshot: FeedSnapshot) => {
    pruneHandled();
    const incoming = snapshot.items.map(asCard);
    announceRevisions(incoming);
    // a card you just acted on stays hidden while the server catches up, unless it is back out for regeneration
    const list = incoming.filter((card) => !app.handled.has(card.id) || card.regen);
    apply(snapshot);
    const was = app.items[app.idx];
    const wasNext = app.items[app.idx + 1];
    if (gridOn()) {
      app.items = list;
      app.idx = 0;
      render();
      return;
    }
    const current = was ? list.find((card) => card.id === was.id) : undefined;
    app.items = current ? [current, ...list.filter((card) => card !== current)] : list;
    app.idx = 0;
    if (!current || !sameState(current, was) || !app.current) {
      render();
      return;
    }
    $("#n").textContent = counterText(app.items.length);
    const [, next] = app.items;
    if (sameState(next, wasNext)) {
      return;
    }
    for (const back of $$(".card.back")) {
      back.remove();
    }
    if (next) {
      addBack(next);
    }
  };

  const merge = (snapshot: FeedSnapshot) => {
    latest = snapshot;
    if (midAction() || merging) {
      app.wantMerge = true;
      apply({ ...snapshot, items: [] });
      return;
    }
    merging = true;
    app.wantMerge = false;
    try {
      mergeItems(snapshot);
    } finally {
      merging = false;
    }
  };

  const load = async () => {
    try {
      const snapshot = await app.api<FeedSnapshot>("/api/feed");
      apply(snapshot);
      app.items = snapshot.items.map(asCard);
      announceRevisions(app.items);
      app.idx = 0;
      render();
      if (!live && snapshot.convexUrl) {
        live = connectLive(snapshot.convexUrl, {
          onFeed: (feed: LiveFeed) => {
            // SAFETY: live.feed sends the same feedCards rows as /api/feed, which Card describes; merge() normalizes each with asCard.
            merge({ ...feed, items: feed.items as Card[] });
          },
          onState: (connected) => {
            liveConnected = connected;
          },
        });
      }
    } catch (error) {
      if (errorText(error) !== "sign in") {
        app.toast(errorText(error));
      }
    }
  };

  const fetchAndMerge = async () => {
    try {
      merge(await app.api<FeedSnapshot>("/api/feed"));
    } catch {
      // the next pulse or live update tries again
    }
  };

  /** Without the live connection: refetch the feed (the pulse said it changed, or a merge waited for a sheet). */
  const mergeLatest = () => {
    if (liveConnected && latest) {
      merge(latest);
      return;
    }
    void fetchAndMerge();
  };

  const pulse = async () => {
    if (document.hidden || liveConnected) {
      return;
    }
    try {
      const status = await app.api<FeedStatus & { feed: string }>("/api/pulse");
      showStatus(app, status);
      if (feedSig !== null && status.feed !== feedSig) {
        mergeLatest();
      }
      feedSig = status.feed;
      if (app.wantMerge) {
        mergeLatest();
      }
    } catch {
      // the next pulse tries again
    }
  };

  const fetchStatus = async () => {
    try {
      showStatus(app, await app.api<FeedStatus>("/api/pulse"));
    } catch {
      // the next pulse tries again
    }
  };

  const refreshDot = () => {
    if (liveConnected) {
      return;
    }
    void fetchStatus();
  };

  // ---------- actions ----------
  const undoTo = (card: Card) => {
    void attempt(app, async () => {
      skipped.hideBarFor(card);
      await app.api("/api/decide", { action: "undo", id: card.id });
      app.handled.delete(card.id);
      app.items.splice(app.idx, 0, { ...card, deferred: null, regen: null, rejection: null });
      render();
    });
  };

  const skip = () => {
    const card = app.items[app.idx];
    if (!card) {
      return;
    }
    advance(-1);
    void attempt(app, async () => {
      if (card.thread) {
        await app.api("/api/thread", { action: "skip", id: card.threadId });
        app.toast(`Skipped ${card.parts.length} posts`, () => {
          void attempt(app, async () => {
            await app.api("/api/thread", { action: "undoskip", id: card.threadId });
            app.handled.delete(card.id);
            app.items.splice(app.idx, 0, card);
            render();
          });
        });
        return;
      }
      await app.api("/api/decide", { action: "pass", id: card.id });
      app.toast("Skipped", () => {
        skipped.hideBar();
        undoTo(card);
      });
      skipped.showBar(card);
    });
  };

  // Later: the card goes to the back of the queue without a decision (saved on the server, so the order holds).
  const later = () => {
    const card = app.items[app.idx];
    if (!card) {
      return;
    }
    if (card.regen) {
      snapBack();
      app.toast("It's already waiting for its revision");
      return;
    }
    if (app.items.length - app.idx < 2) {
      snapBack();
      app.toast("Nothing else in the queue");
      return;
    }
    const previous = card.deferred;
    advance("up");
    // advance() stepped past it; move it to the end instead
    app.idx -= 1;
    app.items.splice(app.idx, 1);
    app.items.push(card);
    app.handled.delete(card.id);
    void attempt(app, async () => {
      const result = card.thread
        ? await app.api<{ deferred: string | null }>("/api/thread", {
            action: "defer",
            id: card.threadId,
          })
        : await app.api<{ deferred: string | null }>("/api/defer", { id: card.id });
      card.deferred = result.deferred;
      if (gridOn() && !app.busy) {
        render();
      }
      app.toast("Moved to the back", () => {
        const index = app.items.indexOf(card, app.idx);
        if (index === -1) {
          return;
        }
        void attempt(app, async () => {
          await (card.thread
            ? app.api("/api/thread", {
                action: "defer",
                id: card.threadId,
                prev: previous,
                undo: true,
              })
            : app.api("/api/defer", { id: card.id, prev: previous, undo: true }));
          card.deferred = previous;
          app.items.splice(index, 1);
          app.items.splice(app.idx, 0, card);
          render();
        });
      });
    });
  };

  app.view = {
    advance,
    front,
    gridOn,
    load,
    mergeLatest,
    midAction,
    pick,
    refreshDot,
    render,
    snapBack,
  };
  app.actions = {
    later,
    makeThread: threads.makeThread,
    openActivity: activity.open,
    openDetail: detail.open,
    openEdit: () => {
      const card = app.items[app.idx];
      compose.openEdit(card?.thread ? card : null, card?.regen?.note ?? "");
    },
    openPost: post.openPost,
    openSkipped: skipped.open,
    openThread: threads.openThread,
    skip,
    undoTo,
  };

  app.listen($("#fNo"), "click", () => {
    app.actions.skip();
  });
  app.listen($("#fEd"), "click", () => {
    app.actions.openEdit();
  });
  app.listen($("#fGo"), "click", () => {
    app.actions.openPost();
  });
  app.listen($("#fLater"), "click", () => {
    app.actions.later();
  });
  app.listen($("#bView"), "click", () => {
    if (midAction()) {
      return;
    }
    if (focusId) {
      exitBig();
      return;
    }
    gridPref = !gridPref;
    store.set("feed.view", gridPref ? "grid" : "card");
    pickBack = null;
    render();
  });
  app.listen($("#bBack"), "click", () => {
    if (!midAction()) {
      exitBig();
    }
  });
  // Desktop arrow keys: up = later, left = skip, right = post, down = needs edits. The grid acts on the hovered tile.
  app.listen(document, "keydown", (event) => {
    if (event.key === "Escape" && focusId && !app.sheet && !app.busy) {
      exitBig();
      return;
    }
    const keys = new Map([
      ["ArrowDown", app.actions.openEdit],
      ["ArrowLeft", app.actions.skip],
      ["ArrowRight", app.actions.openPost],
      ["ArrowUp", app.actions.later],
    ]);
    const run = keys.get(event.key);
    if (!run || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat) {
      return;
    }
    if (isEditableTarget(document.activeElement) || midAction() || !app.items[app.idx]) {
      return;
    }
    event.preventDefault();
    if (gridOn()) {
      const target =
        (hoverTile?.isConnected ? cardOf.get(hoverTile) : undefined) ?? app.items[app.idx];
      if (!target || !pick(target)) {
        return;
      }
    }
    run();
  });
  wide.addEventListener(
    "change",
    () => {
      if (midAction()) {
        return;
      }
      if (!wide.matches) {
        focusId = null;
        focusBack = null;
      }
      pickBack = null;
      render();
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) {
        void pulse();
      }
    },
    { signal },
  );

  const pulseTimer = window.setInterval(() => {
    void pulse();
  }, 3000);
  const boot = async () => {
    await load();
    await pulse();
  };
  void boot();

  return () => {
    controller.abort();
    clearInterval(pulseTimer);
    for (const timer of app.timers) {
      clearTimeout(timer);
    }
    activity.close();
    detail.close();
    live?.close();
    releaseViewport();
    for (const card of $$(".card")) {
      card.remove();
    }
  };
};
