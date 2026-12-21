"use client";
// Live reads and writes over the Convex client. A read never throws into the React tree: it answers a status union,
// and a refused token asks the session for a fresh pair. A write is an Effect (token-retry.ts): a refused owner token
// is renewed and the write runs once more; an expected refusal comes back as `{ error, status }`, a `Refused`.
import { useQuery_experimental as useConvexQuery } from "convex/react";
import type { UseQueryResult } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import * as Effect from "effect/Effect";
import { useCallback, useEffect, useMemo } from "react";
import { useLiveTokens } from "./live-session";
import { accepted, liveWrite, tokenRefusalOf, withFreshToken } from "./token-retry";
import type { Refusal } from "./token-retry";

/**
 * Subscribe to a live query; `"skip"` keeps it off. A refused token renews the session's pair. The answer keeps its identity
 * until Convex sends a new result, so what is derived from it can be memoized.
 */
export const useLiveQuery = <Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): UseQueryResult<FunctionReturnType<Query>> => {
  const { renew } = useLiveTokens();
  const state = useConvexQuery({ args, query });
  const data = state.status === "success" ? state.data : undefined;
  const error = state.status === "error" ? state.error : undefined;
  // Convex refused the view token (expired or rotated): a fresh pair resubscribes with new args.
  const tokenRefused = error !== undefined && tokenRefusalOf(error) !== null;
  useEffect(() => {
    if (tokenRefused) {
      void renew();
    }
  }, [renew, tokenRefused]);
  return useMemo((): UseQueryResult<FunctionReturnType<Query>> => {
    if (error !== undefined) {
      return { error, status: "error" };
    }
    return data === undefined ? { status: "pending" } : { data, status: "success" };
  }, [data, error]);
};

/** The owner's write runner: it calls with the current owner token, and once more with a fresh one if refused. */
export const useOwnerWrite = () => {
  const { ownerToken, renew } = useLiveTokens();
  return useCallback(
    <T extends object>(mutate: (token: string) => Promise<Refusal | T>) =>
      withFreshToken(
        (token) =>
          liveWrite(() => mutate(token)).pipe(Effect.flatMap((result) => accepted(result))),
        ownerToken,
        async () => {
          const fresh = await renew();
          return fresh?.ownerToken ?? null;
        },
      ),
    [ownerToken, renew],
  );
};
