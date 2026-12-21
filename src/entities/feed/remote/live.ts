"use client";
// The live reads: the swipe feed with its status, the Activity list, and one card's details. Each is a typed Convex
// subscription, normalized once per result; nothing here keeps its own copy of the order.
import { useConvexConnectionState } from "convex/react";
import { useMemo } from "react";
import { api } from "@convex/_generated/api";
import { useLiveQuery, useLiveTokens } from "@/integrations/convex";
import { toCard } from "../model/card";
import type { Card } from "../model/card";
import type { FeedStatus } from "../model/replies";
import { toActivityRow, toDetail } from "../model/request";
import type { ActivityRow, Detail, DetailTarget } from "../model/request";

export type Live<A> =
  | { readonly status: "error" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: A };

export interface FeedSnapshot {
  readonly cards: readonly Card[];
  readonly status: FeedStatus;
}

const LOADING = { status: "loading" } as const;
const FAILED = { status: "error" } as const;

/** The swipe queue in the order Convex gives it, and the status line data. */
export const useFeed = (): Live<FeedSnapshot> => {
  const { viewToken } = useLiveTokens();
  const state = useLiveQuery(api.live.feed, { token: viewToken });
  return useMemo(() => {
    if (state.status !== "success") {
      return state.status === "error" ? FAILED : LOADING;
    }
    const { items, ...status } = state.data;
    return { status: "ready", value: { cards: items.map(toCard), status } };
  }, [state]);
};

/** Every recent request; subscribed only while `active` (the Activity sheet is open). */
export const useActivity = (active: boolean): Live<readonly ActivityRow[]> => {
  const { viewToken } = useLiveTokens();
  const state = useLiveQuery(api.live.activity, active ? { token: viewToken } : "skip");
  return useMemo(() => {
    if (state.status !== "success") {
      return state.status === "error" ? FAILED : LOADING;
    }
    return { status: "ready", value: state.data.map(toActivityRow) };
  }, [state]);
};

/** One card or request, live, for the details sheet; `null` keeps it off. */
export const useDetail = (target: DetailTarget | null): Live<Detail> => {
  const { viewToken } = useLiveTokens();
  const state = useLiveQuery(
    api.live.detail,
    target === null ? "skip" : { ...target, token: viewToken },
  );
  return useMemo(() => {
    if (state.status !== "success") {
      return state.status === "error" ? FAILED : LOADING;
    }
    return { status: "ready", value: toDetail(state.data) };
  }, [state]);
};

/** Whether the websocket is up right now (the top bar shows an offline state when it is not). */
export const useLiveConnected = () => {
  const state = useConvexConnectionState();
  return state.isWebSocketConnected || !state.hasEverConnected;
};
