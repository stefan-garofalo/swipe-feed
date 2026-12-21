// Shared state and services for the feed's modules: the queue, the network, toasts and sheets. The view and the
// actions are filled in by feed-app.ts and the feature modules once they are wired up.
import { field, parseJson, text as jsonText } from "@/lib/json";
import type { Json, JsonRecord } from "@/lib/json";
import { $, errorText, wait } from "./dom";
import type { Card, Schedule, XState } from "./types";

export type When = "at" | "auto" | "now";

/** A when button's data-w value; the sheets offer only these three. */
export const toWhen = (value: string | undefined): When =>
  value === "at" || value === "now" ? value : "auto";

export interface View {
  advance: (direction: number | "up") => void;
  front: (card: Card) => void;
  gridOn: () => boolean;
  load: () => Promise<void>;
  mergeLatest: () => void;
  midAction: () => boolean;
  pick: (card: Card) => boolean;
  refreshDot: () => void;
  render: () => void;
  snapBack: () => void;
}

export interface Actions {
  later: () => void;
  makeThread: (card: Card) => void;
  openActivity: () => void;
  openDetail: (target: {
    itemId?: string | null;
    requestId?: string | null;
    threadId?: string | null;
  }) => void;
  openEdit: () => void;
  openPost: () => void;
  openSkipped: () => void;
  openThread: (card: Card) => void;
  skip: () => void;
  undoTo: (card: Card) => void;
}

export interface App {
  actions: Actions;
  api: <T = JsonRecord>(path: string, body?: JsonRecord) => Promise<T>;
  blobAccess: "private" | "public";
  busy: boolean;
  captionMax: number;
  closeSheet: (keepCard?: boolean) => void;
  current: HTMLElement | null;
  handled: Map<string, number>;
  idx: number;
  items: Card[];
  listen: <K extends keyof HTMLElementEventMap>(
    target: Document | HTMLElement | Window,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
  ) => void;
  openSheet: (id: string) => void;
  sched: Schedule;
  sheet: string | null;
  signal: AbortSignal;
  spacing: number;
  spacingDirty: boolean;
  timers: number[];
  toast: (text: string, undo?: (() => void) | null, ms?: number) => void;
  tz: string;
  view: View;
  wantMerge: boolean;
  x: XState | null;
}

const RETRY_MS = [600, 1500, 3000];

/** Phone networks drop requests ("Failed to fetch") after sleep or a network switch: retry those with backoff. */
const fetchWithRetry = async (path: string, init: RequestInit, attempt = 0): Promise<Response> => {
  try {
    return await fetch(path, init);
  } catch {
    const delay = RETRY_MS[attempt];
    if (delay === undefined) {
      throw new Error("No connection to the feed server, tap again");
    }
    await wait(delay);
    return fetchWithRetry(path, init, attempt + 1);
  }
};

/** The response body as JSON; an empty or broken body reads as an empty object. */
const readJson = async (response: Response): Promise<Json> => {
  try {
    return parseJson(await response.text());
  } catch {
    return {};
  }
};

const noop = () => {
  // filled in when the module that owns it starts
};

export const createApp = (signal: AbortSignal): App => {
  let toastTimer = 0;
  let undoFn: (() => void) | null = null;
  const app: App = {
    actions: {
      later: noop,
      makeThread: noop,
      openActivity: noop,
      openDetail: noop,
      openEdit: noop,
      openPost: noop,
      openSkipped: noop,
      openThread: noop,
      skip: noop,
      undoTo: noop,
    },
    api: async <T>(path: string, body?: JsonRecord) => {
      const init: RequestInit = body
        ? {
            body: JSON.stringify(body),
            cache: "no-store",
            headers: { "content-type": "application/json" },
            method: "POST",
          }
        : { cache: "no-store" };
      const response = await fetchWithRetry(path, init);
      if (response.status === 401) {
        location.href = "/login";
        throw new Error("sign in");
      }
      const data = await readJson(response);
      if (!response.ok) {
        const message = field(data, "error");
        throw new Error(
          message === undefined || message === null ? "Request failed" : jsonText(message),
        );
      }
      // SAFETY: each caller names the JSON shape its route answers with.
      return data as T;
    },
    blobAccess: "private",
    busy: false,
    captionMax: 280,
    closeSheet: (keepCard = false) => {
      if (!app.sheet) {
        return;
      }
      $(app.sheet).classList.remove("on");
      $("#scrim").classList.remove("on");
      app.sheet = null;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      if (!keepCard) {
        app.view.snapBack();
      }
      if (app.wantMerge) {
        app.timers.push(window.setTimeout(app.view.mergeLatest, 300));
      }
    },
    current: null,
    handled: new Map(),
    idx: 0,
    items: [],
    listen: (target, type, handler) => {
      // SAFETY: the handler is registered for exactly the event type K it was typed with.
      target.addEventListener(type, handler as EventListener, { signal });
    },
    openSheet: (id) => {
      $("#toast").classList.remove("on");
      clearTimeout(toastTimer);
      app.sheet = id;
      $("#scrim").classList.add("on");
      $(id).classList.add("on");
    },
    sched: {},
    sheet: null,
    signal,
    spacing: 150,
    spacingDirty: false,
    timers: [],
    toast: (text, undo = null, ms = 0) => {
      $("#toastT").textContent = text;
      undoFn = undo;
      $("#toast").classList.toggle("u", Boolean(undo));
      $("#toast").classList.add("on");
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(
        () => {
          $("#toast").classList.remove("on");
          undoFn = null;
        },
        ms || (undo ? 5000 : 2600),
      );
    },
    tz: "Europe/Rome",
    view: {
      advance: noop,
      front: noop,
      gridOn: () => false,
      load: async () => {
        await Promise.resolve();
      },
      mergeLatest: noop,
      midAction: () => false,
      pick: () => false,
      refreshDot: noop,
      render: noop,
      snapBack: noop,
    },
    wantMerge: false,
    x: null,
  };
  app.listen($("#toastU"), "click", () => {
    const undo = undoFn;
    $("#toast").classList.remove("on");
    undoFn = null;
    undo?.();
  });
  app.listen($("#scrim"), "click", () => {
    app.closeSheet();
  });
  for (const button of document.querySelectorAll<HTMLElement>("[data-close]")) {
    app.listen(button, "click", () => {
      app.closeSheet();
    });
  }
  return app;
};

/** Run an async action and show its error as a toast. */
export const attempt = async (app: App, task: () => Promise<void>) => {
  try {
    await task();
  } catch (error) {
    if (errorText(error) !== "sign in") {
      app.toast(errorText(error));
    }
  }
};

/** `attempt`, then `after` once it has settled (re-enable a button, redraw). */
export const attemptThen = async (app: App, task: () => Promise<void>, after: () => void) => {
  try {
    await attempt(app, task);
  } finally {
    after();
  }
};
