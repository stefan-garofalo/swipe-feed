// The details sheet: what an Activity row is about, live, with the action that fits where the card is now.
// Cards in the swipe queue open there instead (activity.ts); this covers scheduled, posted, skipped and failed cards,
// batch requests and threads.
import { record } from "@/lib/json";
import { attempt } from "./app";
import type { App } from "./app";
import { $, ago, esc, fmtTime } from "./dom";
import type { DetailTarget, Live, LiveDetail } from "./live";
import { rejectionHtml } from "./skipped";
import { asCard } from "./types";
import type { Card } from "./types";

type Detail = LiveDetail;
type DetailItem = NonNullable<Detail["item"]>;
type DetailRequest = NonNullable<Detail["request"]>;
type DetailThread = NonNullable<Detail["thread"]>;

const WHERE = new Map([
  ["edit", "Out for regeneration"],
  ["failed", "Failed"],
  ["pass", "Skipped"],
  ["posted", "Posted"],
  ["posting", "Posting now"],
  ["queue", "In your swipe queue"],
  ["queued", "Posting soon"],
  ["scheduled", "Scheduled"],
  ["skipped", "Skipped"],
]);

const fact = (label: string, value: string | null | undefined) =>
  value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : "";

const mediaBlock = (item: DetailItem) => {
  if (!item.media) {
    return "";
  }
  const inner =
    item.kind === "video"
      ? `<video src="${esc(item.media)}" poster="${esc(item.thumb ?? "")}" controls playsinline preload="metadata"></video>`
      : `<img src="${esc(item.media)}" alt="">`;
  return `<div class="dm">${inner}</div>`;
};

/** When the card goes out: its decision's slot, or a queued request's run time. */
const whenText = (item: DetailItem, request: DetailRequest | null, tz: string) => {
  if (item.decision?.scheduleAt) {
    return fmtTime(item.decision.scheduleAt, tz);
  }
  if (request?.runAt && request.status === "queued") {
    return fmtTime(request.runAt, tz);
  }
  return "";
};

const reasonHtml = (item: DetailItem) =>
  item.rejection
    ? `<div class="row" style="border:0;padding:6px 0 0"><div class="b">${rejectionHtml(item.rejection)}</div></div>`
    : "";

const itemBody = (detail: Detail, item: DetailItem, tz: string) => {
  const { decision } = item;
  const { request } = detail;
  const where = WHERE.get(item.where) ?? item.where;
  const when = whenText(item, request, tz);
  const reason = reasonHtml(item);
  const guidance = request?.kind === "edit" ? String(record(request.payload).text ?? "") : "";
  return `${mediaBlock(item)}
    <p class="dcap">${esc(item.caption || item.title || "No caption yet")}</p>
    <div class="dst${item.where === "failed" ? " bad" : ""}">${esc(where)}${when ? ` · ${esc(when)}` : ""}</div>
    ${reason}
    <dl>${fact("Piece", `#${item.num ?? ""} · ${item.title}`)}${fact("Your guidance", guidance)}${fact("Agent", request?.result ?? decision?.error ?? "")}${fact("Request", request ? `${request.kind} · ${request.status} · ${ago(request.updated)}` : "")}${fact("Quote", item.quote?.url ?? "")}</dl>`;
};

const requestBody = (detail: Detail) => {
  const { request } = detail;
  if (!request) {
    return '<div class="sec">This request is gone.</div>';
  }
  const payload = record(request.payload);
  const images = Array.isArray(payload.images) ? payload.images.length : 0;
  const { thread } = detail;
  const parts = thread
    ? thread.parts.map((part, index) => `${index + 1}. ${part.text}`).join("\n")
    : "";
  return `<div class="dst">${esc(request.kind === "batch" ? `Batch of ${String(payload.count ?? 10)}` : request.kind)} · ${esc(request.status)}</div>
    <dl>${fact("Brief", String(payload.text ?? ""))}${fact("Images", images ? String(images) : "")}${fact("Agent", request.result)}${fact("Thread", parts)}${fact("Sent", ago(request.created))}${fact("Updated", ago(request.updated))}</dl>`;
};

const itemActions = (item: DetailItem, request: DetailRequest | null) => {
  const buttons: string[] = [];
  const { where } = item;
  if (where === "queue" || where === "edit") {
    buttons.push('<button class="primary" type="button" data-d="front">Open in the feed</button>');
  }
  if (where === "scheduled" || where === "queued" || where === "failed") {
    buttons.push(
      '<button class="primary" type="button" data-d="undo">Back to drafts to edit or reschedule</button>',
    );
  }
  if (where === "failed" && request) {
    buttons.push('<button class="pill" type="button" data-d="retry">Retry</button>');
  }
  if (where === "skipped") {
    buttons.push(
      '<button class="primary" type="button" data-d="restore">Restore to the feed</button>',
    );
  }
  if (item.decision?.tweetUrl) {
    buttons.push(
      `<a class="pill" href="${esc(item.decision.tweetUrl)}" target="_blank" rel="noopener">View on X</a>`,
    );
  }
  return buttons;
};

const threadActions = (thread: DetailThread) => {
  const buttons: string[] = [];
  if (thread.status === "draft") {
    buttons.push('<button class="primary" type="button" data-d="thread">Open thread</button>');
  }
  if (thread.url) {
    buttons.push(
      `<a class="pill" href="${esc(thread.url)}" target="_blank" rel="noopener">View on X</a>`,
    );
  }
  return buttons;
};

/** The buttons that fit where the card or request is now. */
const actionsFor = (detail: Detail) => {
  const { item, request, thread } = detail;
  const buttons: string[] = [];
  if (item) {
    buttons.push(...itemActions(item, request));
  } else if (thread) {
    buttons.push(...threadActions(thread));
  }
  if (request && !item && request.status === "queued") {
    buttons.push('<button class="pill" type="button" data-d="cancel">Cancel request</button>');
  }
  if (request?.status === "failed" && !item) {
    buttons.push('<button class="pill" type="button" data-d="retry">Retry</button>');
  }
  return buttons.join("");
};

export const initDetail = (app: App, getLive: () => Live | null) => {
  let stop: (() => void) | null = null;
  let current: Detail | null = null;
  let target: DetailTarget = {};

  const close = () => {
    stop?.();
    stop = null;
    current = null;
  };

  /** Bring a card that is back among the drafts to the front of the queue. */
  const toFront = async (itemId: string) => {
    await app.view.load();
    const card = app.items.find((item) => item.id === itemId);
    app.closeSheet(true);
    close();
    if (card) {
      app.view.front(card);
    }
  };

  const draw = (detail: Detail) => {
    current = detail;
    const { item, request, thread } = detail;
    let title = "Request";
    if (item) {
      title = `#${item.num ?? ""} ${item.title}`.trim();
    } else if (thread) {
      ({ title } = thread);
    } else if (request?.kind === "batch") {
      title = "Batch request";
    }
    $("#dTitle").textContent = title;
    $("#dBody").innerHTML = item ? itemBody(detail, item, app.tz) : requestBody(detail);
    $("#dActs").innerHTML = actionsFor(detail);
  };

  const open = (next: {
    itemId?: string | null;
    requestId?: string | null;
    threadId?: string | null;
  }) => {
    target = {};
    for (const key of ["itemId", "requestId", "threadId"] as const) {
      const value = next[key];
      if (value) {
        target[key] = value;
      }
    }
    app.closeSheet(true);
    close();
    $("#dTitle").textContent = "Details";
    $("#dBody").innerHTML = '<div class="sec">Loading…</div>';
    $("#dActs").innerHTML = "";
    app.openSheet("#shDetail");
    const live = getLive();
    if (live) {
      stop = live.watchDetail(target, draw);
      return;
    }
    const query = new URLSearchParams(Object.entries(target)).toString();
    void attempt(app, async () => {
      draw(await app.api<Detail>(`/api/item?${query}`));
    });
  };

  const run = (action: string) => {
    const detail = current;
    if (!detail) {
      return;
    }
    const itemId = detail.item?.id ?? "";
    const requestId = detail.request?.id ?? "";
    void attempt(app, async () => {
      if (action === "front") {
        await toFront(itemId);
      } else if (action === "undo") {
        await app.api("/api/decide", { action: "undo", id: itemId });
        app.handled.delete(itemId);
        await toFront(itemId);
        app.toast("Back in your drafts");
      } else if (action === "restore") {
        await app.api("/api/restore", { id: itemId });
        await toFront(itemId);
        app.toast("Back in the feed");
      } else if (action === "retry") {
        await app.api("/api/request", { action: "retry", id: requestId });
        app.toast("Retrying now");
      } else if (action === "cancel") {
        await app.api("/api/request", { action: "cancel", id: requestId });
        app.toast("Canceled");
      } else if (action === "thread" && detail.thread) {
        const card: Card = asCard({ ...detail.thread, regen: null });
        app.closeSheet(true);
        close();
        app.actions.openThread(card);
      }
      app.view.refreshDot();
    });
  };

  app.listen($("#dActs"), "click", (event) => {
    const button =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-d]") : null;
    if (button) {
      run(button.dataset.d ?? "");
    }
  });
  app.listen($("#dClose"), "click", () => {
    close();
    app.closeSheet(true);
  });

  return { close, open };
};
