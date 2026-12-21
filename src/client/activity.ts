// The Activity sheet: posting schedule, the agent's edit and batch work, and every request. Rows update live; a tap on
// any row opens its card (in the swipe queue if it is there, otherwise the details sheet).
import { attempt, attemptThen } from "./app";
import type { App } from "./app";
import { $, $$, $button, ago, errorText, esc, fmtMin, fmtTime } from "./dom";
import type { Live } from "./live";
import type { Slots } from "./post";
import type { ActivityRow, Schedule } from "./types";

const POST_LABELS = new Map([
  ["claimed", "Posting…"],
  ["done", "Posted"],
  ["failed", "Failed"],
  ["posted", "Posted"],
  ["posting", "Posting…"],
  ["queued", "Posting soon"],
  ["scheduled", "Scheduled"],
]);

const LABEL = new Map([
  [
    "batch",
    new Map([
      ["claimed", "Your agent picked it up"],
      ["done", "Done"],
      ["failed", "Failed"],
      ["queued", "Waiting for your agent"],
      ["sent", "Sent to your agent"],
      ["working", "Your agent is working on it"],
    ]),
  ],
  [
    "edit",
    new Map([
      ["claimed", "In progress: your agent picked it up"],
      ["done", "Revised card is back in the feed"],
      ["failed", "Regeneration failed"],
      ["queued", "Sent back: waiting for your agent"],
      ["sent", "Sent to your agent"],
      ["working", "Regenerating…"],
    ]),
  ],
  ["post", POST_LABELS],
  ["thread", POST_LABELS],
]);

const RETRY_CHECK = "Retry only if you checked X and the post is not there. Send it again?";

const SPACING_STEPS = [30, 60, 90, 120, 150, 180, 210, 240, 300, 360];
const isPost = (row: ActivityRow) => row.kind === "post" || row.kind === "thread";
const IN_FLIGHT = new Set(["queued", "claimed", "posting"]);

export const isLater = (row: ActivityRow) =>
  isPost(row) &&
  row.status === "queued" &&
  Boolean(row.runAt) &&
  new Date(row.runAt ?? "").getTime() > Date.now() + 60_000;

const titleOf = (row: ActivityRow) => {
  const { payload } = row;
  const text = String(payload.text ?? "");
  if (row.kind === "batch") {
    return `Batch of ${String(payload.count ?? 10)}${text ? `: ${text}` : ""}`;
  }
  if (row.kind === "edit") {
    return payload.thread ? `Edit thread: ${text}` : `Edit #${row.num ?? ""}: ${text}`;
  }
  if (row.kind === "thread") {
    return `Thread (${Array.isArray(payload.parts) ? payload.parts.length : 0}): ${String(payload.caption ?? "")}`;
  }
  return String(payload.caption ?? row.title ?? "");
};

export const statusText = (row: ActivityRow, tz: string) => {
  const later = isLater(row);
  const label = later
    ? `Scheduled ${fmtTime(row.runAt, tz)}${row.when === "auto" ? " · hot hours" : ""}`
    : (LABEL.get(row.kind)?.get(row.status) ?? row.status);
  const images = Array.isArray(row.payload.images) ? row.payload.images.length : 0;
  const prefix = images ? `${images} image${images > 1 ? "s" : ""} · ` : "";
  if (row.status === "failed") {
    return prefix + (row.result ?? "Failed");
  }
  if (row.kind === "thread" && row.result && !later) {
    return prefix + row.result;
  }
  if (row.status === "done" && row.result) {
    return `${prefix}${label} · ${row.result}`;
  }
  if (later) {
    return prefix + label + (row.result ? ` · ${row.result}` : "");
  }
  if (row.status === "posted" && row.result && row.result !== "posted") {
    return `${prefix}${label} · ${row.result}`;
  }
  return `${prefix}${label} · ${ago(row.updated)}`;
};

const actionHtml = (row: ActivityRow) => {
  const id = esc(row.id);
  if (isPost(row) && IN_FLIGHT.has(row.status)) {
    return `<button class="a" type="button" data-act="cancel" data-id="${id}">${row.url ? "Stop" : "Undo"}</button>`;
  }
  if (isPost(row) && row.url && row.status !== "failed") {
    return `<a class="a" href="${esc(row.url)}" target="_blank" rel="noopener">View</a>`;
  }
  if (row.status === "failed") {
    const undo =
      isPost(row) && !row.url
        ? `<button class="a" type="button" data-act="cancel" data-id="${id}">Undo</button>`
        : "";
    return `<button class="a" type="button" data-act="retry" data-id="${id}">Retry</button>${undo}`;
  }
  if (row.status === "queued") {
    return `<button class="a" type="button" data-act="cancel" data-id="${id}">Cancel</button>`;
  }
  return '<svg class="chev" viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6"/></svg>';
};

const HANDLE =
  '<button class="hdl" type="button" aria-label="Drag to reorder"><svg viewBox="0 0 14 22"><circle cx="4" cy="5" r="1.6"/><circle cx="10" cy="5" r="1.6"/><circle cx="4" cy="11" r="1.6"/><circle cx="10" cy="11" r="1.6"/><circle cx="4" cy="17" r="1.6"/><circle cx="10" cy="17" r="1.6"/></svg></button>';

const ICONS = new Map([
  ["batch", "+"],
  ["edit", "✎"],
]);

const signOut = async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {
    // signed out or offline: the login page is where this ends either way
  }
  location.href = "/login";
};

const rowHtml = (row: ActivityRow, tz: string, sortable: boolean) => {
  const pic = row.thumb
    ? `<img src="${esc(row.thumb)}" alt="">`
    : `<div class="ic">${ICONS.get(row.kind) ?? "Aa"}</div>`;
  const live = row.kind === "edit" && ["queued", "sent", "claimed", "working"].includes(row.status);
  const sub = `<div class="s${row.status === "failed" ? " bad" : ""}${live ? " live" : ""}">${esc(statusText(row, tz))}</div>`;
  return `<div class="row open"${sortable ? ` data-rid="${esc(row.id)}"` : ""} data-open="${esc(row.id)}" role="button" tabindex="0">${sortable ? HANDLE : ""}${pic}<div class="b"><div class="t">${esc(titleOf(row))}</div>${sub}</div>${actionHtml(row)}</div>`;
};

export const initActivity = (app: App, slots: Slots, getLive: () => Live | null) => {
  const list = $("#actRows");
  let rows: ActivityRow[] = [];
  let dragging = false;
  let stopLive: (() => void) | null = null;
  let spacingTimer = 0;

  const showSpacing = () => {
    $("#holdMin").textContent = fmtMin(app.spacing);
    $("#hhWin").textContent = `Schedule picks hot hours, ${slots.windowText()}`;
    $button("#holdMinus").disabled = app.spacing <= (SPACING_STEPS[0] ?? 30);
    $button("#holdPlus").disabled = app.spacing >= (SPACING_STEPS.at(-1) ?? 360);
  };

  const draw = (next: ActivityRow[]) => {
    rows = next;
    if (dragging) {
      return;
    }
    const groups: [string, (row: ActivityRow) => boolean][] = [
      ["Needs attention", (row) => row.status === "failed"],
      ["Scheduled", isLater],
      ["In progress", (row) => !isLater(row) && !["done", "posted", "failed"].includes(row.status)],
      ["Done", (row) => ["done", "posted"].includes(row.status)],
    ];
    let html = "";
    for (const [name, test] of groups) {
      const group = rows.filter(test);
      if (group.length) {
        const scheduled = name === "Scheduled";
        if (scheduled) {
          // next to post on top
          group.sort(
            (left, right) =>
              new Date(left.runAt ?? 0).getTime() - new Date(right.runAt ?? 0).getTime(),
          );
        }
        const sortable = scheduled && group.length > 1;
        html += `<div class="sec">${sortable ? "Scheduled · drag to reorder" : name}</div>${group
          .slice(0, name === "Done" ? 25 : 50)
          .map((row) => rowHtml(row, app.tz, sortable))
          .join("")}`;
      }
    }
    list.innerHTML = html || '<div class="sec">Nothing yet</div>';
  };

  const fetchRows = async () => {
    try {
      const result = await app.api<{ requests: ActivityRow[]; schedule?: Schedule }>(
        "/api/activity",
      );
      if (result.schedule) {
        app.sched = result.schedule;
        if (!app.spacingDirty && result.schedule.spacingMin) {
          app.spacing = result.schedule.spacingMin;
        }
        showSpacing();
      }
      draw(result.requests);
    } catch (error) {
      list.innerHTML = `<div class="sec">${esc(errorText(error))}</div>`;
    }
  };

  const open = () => {
    if (dragging) {
      return;
    }
    app.openSheet("#shAct");
    if (!list.children.length) {
      list.innerHTML = '<div class="sec">Loading…</div>';
    }
    void fetchRows();
    stopLive?.();
    const live = getLive();
    stopLive = live
      ? live.watchActivity((next) => {
          if (app.sheet === "#shAct") {
            draw(next);
          }
        })
      : null;
  };

  const act = (id: string, action: string) => {
    const row = rows.find((item) => item.id === id);
    const mayBeOnX = action === "retry" && /Check X/iu.test(row?.result ?? "");
    // oxlint-disable-next-line no-alert -- resending something that may already be on X needs an explicit yes
    if (mayBeOnX && !confirm(RETRY_CHECK)) {
      return;
    }
    void attempt(app, async () => {
      const result = await app.api<{ of?: number; stopped?: boolean; up?: number }>(
        "/api/request",
        { action, id },
      );
      if (action !== "cancel") {
        app.toast("Retrying now");
      } else if (result.stopped) {
        app.toast(`Stopped: ${result.up} of ${result.of} posts are up`);
      } else {
        app.toast("Stopped. Back in your feed as a draft");
        app.handled.clear();
        await app.view.load();
      }
      await fetchRows();
      app.view.refreshDot();
    });
  };

  /** Drag a waiting post by its handle. The times stay where they are; the posts move between them. */
  const drag = (handle: HTMLElement, event: PointerEvent) => {
    const row = handle.closest<HTMLElement>(".row");
    const scroller = $("#actList");
    if (dragging || !row) {
      return;
    }
    const order = () => $$(".row[data-rid]", list).map((item) => item.dataset.rid ?? "");
    event.preventDefault();
    event.stopPropagation();
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // the pointer is already gone: the drag still works without capture
    }
    const before = order().join(",");
    let origin = event.clientY;
    let last = event.clientY;
    dragging = true;
    row.classList.add("lift");
    list.classList.add("sorting");
    const place = () => {
      let delta = last - origin;
      // the neighbour moves, never the lifted row, so the pointer stays captured
      let moved = true;
      while (moved) {
        moved = false;
        const previous =
          row.previousElementSibling instanceof HTMLElement ? row.previousElementSibling : null;
        const next = row.nextElementSibling instanceof HTMLElement ? row.nextElementSibling : null;
        if (previous?.dataset.rid && delta < -previous.offsetHeight / 2) {
          const height = previous.offsetHeight;
          row.after(previous);
          origin -= height;
          delta += height;
          moved = true;
        } else if (next?.dataset.rid && delta > next.offsetHeight / 2) {
          const height = next.offsetHeight;
          row.before(next);
          origin += height;
          delta -= height;
          moved = true;
        }
      }
      row.style.transform = `translateY(${delta}px)`;
    };
    const onMove = (move: PointerEvent) => {
      last = move.clientY;
      const bounds = scroller.getBoundingClientRect();
      const top = scroller.scrollTop;
      if (last < bounds.top + 36) {
        scroller.scrollTop -= 14;
      } else if (last > bounds.bottom - 36) {
        scroller.scrollTop += 14;
      }
      origin -= scroller.scrollTop - top;
      place();
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      row.style.transform = "";
      row.classList.remove("lift");
      list.classList.remove("sorting");
      dragging = false;
      const ids = order();
      if (ids.join(",") === before) {
        return;
      }
      void attemptThen(
        app,
        async () => {
          await app.api("/api/reorder", { ids });
        },
        () => {
          void fetchRows();
        },
      );
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const openRow = (id: string) => {
    const row = rows.find((item) => item.id === id);
    if (!row) {
      return;
    }
    const queued = row.itemId ? app.items.find((card) => card.id === row.itemId) : undefined;
    const thread = row.threadId
      ? app.items.find((card) => card.threadId === row.threadId)
      : undefined;
    const card = queued ?? thread;
    if (card) {
      // already in the swipe queue: bring it to the front, ready to swipe
      app.closeSheet(true);
      app.view.front(card);
      return;
    }
    app.actions.openDetail({ itemId: row.itemId, requestId: row.id, threadId: row.threadId });
  };

  app.listen(list, "click", (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const button = target?.closest<HTMLElement>("[data-act]");
    if (button) {
      act(button.dataset.id ?? "", button.dataset.act ?? "");
      return;
    }
    if (target?.closest("a, .hdl")) {
      return;
    }
    const row = target?.closest<HTMLElement>("[data-open]");
    if (row) {
      openRow(row.dataset.open ?? "");
    }
  });
  app.listen(list, "keydown", (event) => {
    const row =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-open]") : null;
    if (row && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openRow(row.dataset.open ?? "");
    }
  });
  app.listen(list, "pointerdown", (event) => {
    const handle =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".hdl") : null;
    if (handle) {
      drag(handle, event);
    }
  });

  const saveSpacing = async (want: number) => {
    try {
      const result = await app.api<{ schedule?: Schedule; spacingMin: number }>("/api/settings", {
        spacingMin: want,
      });
      if (app.spacing === want) {
        app.spacing = result.spacingMin;
        app.sched = result.schedule ?? app.sched;
        app.spacingDirty = false;
        showSpacing();
        slots.reset();
        app.toast(`Scheduled posts keep ${fmtMin(app.spacing)} apart`);
      }
    } catch (error) {
      app.spacingDirty = false;
      app.toast(errorText(error));
    }
  };

  /** Gap stepper: saves 700 ms after the last tap, so stepping 150 to 90 is one request. */
  const step = (direction: number) => {
    const at = SPACING_STEPS.findIndex((value) => value >= app.spacing);
    let index = at;
    if (at === -1) {
      index = SPACING_STEPS.length - 1;
    } else if (SPACING_STEPS[at] !== app.spacing && direction > 0) {
      index = at - 1;
    }
    app.spacing =
      SPACING_STEPS[Math.max(0, Math.min(SPACING_STEPS.length - 1, index + direction))] ??
      app.spacing;
    app.spacingDirty = true;
    showSpacing();
    clearTimeout(spacingTimer);
    spacingTimer = window.setTimeout(() => {
      void saveSpacing(app.spacing);
    }, 700);
  };
  app.listen($("#holdMinus"), "click", () => {
    step(-1);
  });
  app.listen($("#holdPlus"), "click", () => {
    step(1);
  });
  app.listen($("#bSignOut"), "click", () => {
    void signOut();
  });
  app.listen($("#bAct"), "click", open);

  return {
    close: () => {
      stopLive?.();
      stopLive = null;
      clearTimeout(spacingTimer);
    },
    isOpen: () => app.sheet === "#shAct",
    open,
    refresh: fetchRows,
    showSpacing,
  };
};
