// The live connection: one Convex websocket that pushes a fresh feed (and the Activity list, and an open details sheet)
// the moment anything changes. It authenticates with a short-lived, read-only view token from /api/live/token and
// renews it before it expires. If Convex can't be reached, the feed falls back to polling /api/pulse.
import { ConvexClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import { field, parseJson, text } from "@/lib/json";
import { wait } from "./dom";

export type LiveFeed = FunctionReturnType<typeof api.live.feed>;
export type LiveActivity = FunctionReturnType<typeof api.live.activity>;
export type LiveDetail = FunctionReturnType<typeof api.live.detail>;
export interface DetailTarget {
  itemId?: string;
  requestId?: string;
  threadId?: string;
}

interface Handlers {
  onFeed: (feed: LiveFeed) => void;
  onState: (connected: boolean) => void;
}
interface Watch {
  args: Record<string, string>;
  onError?: () => void;
  stop: (() => void) | null;
}

const RENEW_BEFORE_MS = 5 * 60_000;

export interface Live {
  close: () => void;
  watchActivity: (listener: (rows: LiveActivity) => void) => () => void;
  watchDetail: (target: DetailTarget, listener: (detail: LiveDetail) => void) => () => void;
}

/** A detail or Activity watch has no recovery of its own: the feed subscription's error handler renews the token. */
const ignoreWatchError = () => {
  // the next token renewal subscribes again
};

const mint = async () => {
  const response = await fetch("/api/live/token", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`live token ${response.status}`);
  }
  const body = parseJson(await response.text());
  return { expiresAt: text(field(body, "expiresAt")), token: text(field(body, "token")) };
};

export const connectLive = (url: string, { onFeed, onState }: Handlers): Live => {
  const client = new ConvexClient(url, {
    skipConvexDeploymentUrlCheck: true,
    unsavedChangesWarning: false,
  });
  let token = "";
  let closed = false;
  let renewTimer = 0;
  let feedStop: (() => void) | null = null;
  const watches = new Set<{ start: () => void; watch: Watch }>();

  const start = async (): Promise<void> => {
    if (closed) {
      return;
    }
    try {
      const minted = await mint();
      ({ token } = minted);
      clearTimeout(renewTimer);
      renewTimer = window.setTimeout(
        () => {
          void start();
        },
        Math.max(60_000, new Date(minted.expiresAt).getTime() - Date.now() - RENEW_BEFORE_MS),
      );
    } catch {
      onState(false);
      await wait(10_000);
      return start();
    }
    feedStop?.();
    feedStop = client.onUpdate(
      api.live.feed,
      { token },
      (feed) => {
        onState(true);
        onFeed(feed);
      },
      () => {
        // an expired or rotated token: mint a new one and subscribe again
        onState(false);
        window.setTimeout(() => {
          void start();
        }, 3000);
      },
    );
    for (const entry of watches) {
      entry.start();
    }
  };

  const watch = <T>(
    subscribe: (args: Record<string, string>, listener: (value: T) => void) => () => void,
    args: Record<string, string>,
    listener: (value: T) => void,
  ) => {
    const state: Watch = { args, stop: null };
    const entry = {
      start: () => {
        entry.watch.stop?.();
        entry.watch.stop = token ? subscribe({ ...args, token }, listener) : null;
      },
      watch: state,
    };
    watches.add(entry);
    entry.start();
    return () => {
      entry.watch.stop?.();
      watches.delete(entry);
    };
  };

  void start();
  return {
    close: () => {
      closed = true;
      clearTimeout(renewTimer);
      feedStop?.();
      void client.close();
    },
    watchActivity: (listener) =>
      watch<LiveActivity>(
        (args, onRows) =>
          client.onUpdate(api.live.activity, { token: args.token ?? "" }, onRows, ignoreWatchError),
        {},
        listener,
      ),
    watchDetail: (target, listener) =>
      watch<LiveDetail>(
        (args, onDetail) =>
          client.onUpdate(
            api.live.detail,
            { ...target, token: args.token ?? "" },
            onDetail,
            ignoreWatchError,
          ),
        {},
        listener,
      ),
  };
};
