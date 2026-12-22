"use client";
// Everything the feed page shows and does, assembled once: the live feed and its status, the server's settings, the
// open sheet, the card brought to the front, the desktop grid, and the action hooks wired to the writes.
import { useState } from "react";
import { toast } from "sonner";
import type { XState } from "@/entities/account";
import { connectX } from "@/entities/account/remote";
import type { ActivityRow, Card, Detail, FeedStatus } from "@/entities/feed";
import {
  useActivity,
  useDetail,
  useFeed,
  useFeedWrites,
  useLiveConnected,
} from "@/entities/feed/remote";
import type { Live } from "@/entities/feed/remote";
import type { Settings } from "@/entities/settings";
import { newKey } from "@/modules/device";
import type { FeedControls } from "./feed-controls";
import { detailTarget, NO_SHEET } from "./feed-sheet";
import type { FeedSheet } from "./feed-sheet";
import { useActivityActions } from "./use-activity-actions";
import { useDeckActions } from "./use-deck-actions";
import { useFeedNotices } from "./use-feed-notices";
import { useGridView } from "./use-grid-view";
import { usePush } from "./use-push";
import { useServerSettings } from "./use-server-settings";
import { useThreadActions } from "./use-thread-actions";

/** A live read as a sheet shows it: the value, "error", or null while it loads. */
const shownOf = <A>(live: Live<A>): A | "error" | null => {
  if (live.status === "ready") {
    return live.value;
  }
  return live.status === "error" ? "error" : null;
};

/** The X account as the phone shows it: live from the feed, plus the server's keys and dry-run mode. */
const xStateOf = (status: FeedStatus | null, settings: Settings): XState => {
  const account = status?.xAccount ?? null;
  return {
    canUploadMedia: account?.canUploadMedia ?? false,
    configured: settings.x.configured,
    connected: account?.connected ?? false,
    dryRun: settings.x.dryRun || settings.schedule.dryRun,
    needsReconnect: account?.needsReconnect ?? null,
    username: account?.username ?? null,
  };
};

/** The Activity button's dot: something is open, or something failed. */
export type ActivityDot = "failed" | "none" | "open";

const activityDotOf = (status: FeedStatus | null): ActivityDot => {
  if (status === null || status.open === 0) {
    return "none";
  }
  return status.failed > 0 ? "failed" : "open";
};

/** Deep link from a quote-ready push: `/?handoff=<requestId>`. Strips the query after reading. */
const sheetFromUrl = (): FeedSheet => {
  if (!("document" in globalThis)) {
    return NO_SHEET;
  }
  const id = new URLSearchParams(window.location.search).get("handoff")?.trim() ?? "";
  if (id === "") {
    return NO_SHEET;
  }
  const url = new URL(window.location.href);
  url.searchParams.delete("handoff");
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(window.history.state, "", next === "" ? "/" : next);
  return { kind: "handoff", requestId: id };
};

const liveDetailTarget = (sheet: FeedSheet) => {
  if (sheet.kind === "detail") {
    return sheet.target;
  }
  if (sheet.kind === "handoff") {
    return detailTarget({ itemId: null, requestId: sheet.requestId, threadId: null });
  }
  return null;
};

export const useFeedPage = () => {
  const feed = useFeed();
  const writes = useFeedWrites();
  const online = useLiveConnected();
  const server = useServerSettings();
  const push = usePush();
  const [sheet, setSheet] = useState<FeedSheet>(sheetFromUrl);
  const [frontId, setFrontId] = useState<string | null>(null);
  const [rejectFor, setRejectFor] = useState<Card | null>(null);
  const activity = useActivity(sheet.kind === "activity");
  const detail = useDetail(liveDetailTarget(sheet));

  const ready = feed.status === "ready";
  const cards = ready ? feed.value.cards : [];
  const status = ready ? feed.value.status : null;
  useFeedNotices(cards, ready);
  const grid = useGridView(cards);
  const { settings } = server;

  const controls: FeedControls = {
    cards,
    setFrontId,
    setRejectFor,
    setSheet,
    timeZone: settings.schedule.timeZone,
    writes,
  };
  const deck = useDeckActions(controls);
  const threads = useThreadActions(controls);
  const rows = useActivityActions(controls, { focus: grid.focus, skip: deck.skip });
  const x = xStateOf(status, settings);

  const openKeyed = (kind: "batch" | "skipped") => {
    setRejectFor(null);
    setSheet({ key: newKey(), kind });
  };

  return {
    activityDot: activityDotOf(status),
    activityRows: shownOf<readonly ActivityRow[]>(activity),
    cards,
    deck,
    detail: shownOf<Detail>(detail),
    /** The live feed could not be read (the session renews its tokens meanwhile). */
    feedError: feed.status === "error",
    /** A card the owner brought to the front of the deck. */
    frontId,
    grid,
    handleClose: () => {
      setSheet(NO_SHEET);
    },
    handleConnectX: () => {
      if (!x.configured) {
        toast("Set X_CLIENT_ID and X_CLIENT_SECRET in Vercel first", { duration: 5000 });
        return;
      }
      connectX();
    },
    handleOpenActivity: () => {
      setRejectFor(null);
      setSheet({ kind: "activity" });
    },
    handleOpenBatch: () => {
      openKeyed("batch");
    },
    handleOpenBig: (card: Card) => {
      grid.focus(card);
    },
    handleOpenSkipped: () => {
      openKeyed("skipped");
    },
    online,
    push,
    ready,
    rejectFor,
    rows,
    server,
    setFrontId,
    setRejectFor,
    sheet,
    status,
    threads,
    writes,
    x,
  };
};

export type FeedPage = ReturnType<typeof useFeedPage>;
