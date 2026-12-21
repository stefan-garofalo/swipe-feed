"use client";
// The phone's live connection: one Convex client authenticated with two short-lived tokens from the app (a read-only
// view token for live queries and an owner token for writes). Tokens last an hour; they are renewed five minutes
// before they expire, when the app comes back from the background close to that point, and whenever a query or
// write reports one as refused. Until the first pair arrives the provider shows its fallback.
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Outcome } from "@/integrations/effect";

export interface LiveSession {
  readonly convexUrl: string;
  readonly expiresAt: string;
  readonly ownerToken: string;
  readonly viewToken: string;
}

export interface LiveTokens {
  readonly ownerToken: string;
  /**
   * Mint a fresh pair now (a query or write said a token was refused); resolves with the new session, or null when
   * none could be minted. Calls made while one is on its way share it.
   */
  readonly renew: () => Promise<LiveSession | null>;
  readonly viewToken: string;
}

const RENEW_BEFORE_MS = 5 * 60_000;
const MIN_RENEW_MS = 60_000;
const RETRY_MS = 10_000;

/** Outside a LiveSessionProvider there is no session to renew. */
const noRenew = () => Promise.resolve(null);

const LiveTokensContext = createContext<LiveTokens>({
  ownerToken: "",
  renew: noRenew,
  viewToken: "",
});

/** The current tokens. Components below a LiveSessionProvider always see a loaded pair. */
export const useLiveTokens = () => use(LiveTokensContext);

/**
 * One client per deployment for the page's lifetime (leaving the feed is a full page load). Cached by URL, so a
 * re-render or a token renewal never opens a second websocket.
 */
const clients = new Map<string, ConvexReactClient>();
const clientFor = (url: string) => {
  const known = clients.get(url);
  if (known !== undefined) {
    return known;
  }
  const client = new ConvexReactClient(url, {
    skipConvexDeploymentUrlCheck: true,
    unsavedChangesWarning: false,
  });
  clients.set(url, client);
  return client;
};

const renewDelay = (session: LiveSession) =>
  Math.max(MIN_RENEW_MS, new Date(session.expiresAt).getTime() - Date.now() - RENEW_BEFORE_MS);

interface LiveSessionProviderProps {
  readonly children: ReactNode;
  /** Shown until the first token pair arrives. */
  readonly fallback: ReactNode;
  /** Mints a token pair (GET /api/live/token); Composition passes the session Data Source. */
  readonly load: () => Promise<Outcome<LiveSession>>;
}

export const LiveSessionProvider = ({ children, fallback, load }: LiveSessionProviderProps) => {
  const [session, setSession] = useState<LiveSession | null>(null);
  // "wait" holds the pair until its renewal time; "retry" pauses after a failed mint.
  const [phase, setPhase] = useState<"retry" | "wait">("wait");
  const minting = useRef<Promise<LiveSession | null> | null>(null);

  const renew = useCallback(() => {
    minting.current ??= (async () => {
      const outcome = await load();
      minting.current = null;
      if (!outcome.ok) {
        setPhase("retry");
        return null;
      }
      setPhase("wait");
      setSession(outcome.value);
      return outcome.value;
    })();
    return minting.current;
  }, [load]);

  // The first pair, on start.
  useEffect(() => {
    void renew();
  }, [renew]);

  // Renew five minutes before expiry, retry a failed mint after a pause, and renew on return from the background
  // when the pair is close to expiring (a timer can fire late after sleep).
  useEffect(() => {
    const refresh = () => {
      void renew();
    };
    const delay = phase === "wait" && session !== null ? renewDelay(session) : RETRY_MS;
    const timer = session === null && phase === "wait" ? 0 : window.setTimeout(refresh, delay);
    const onVisible = () => {
      if (
        document.visibilityState === "visible" &&
        session !== null &&
        renewDelay(session) <= MIN_RENEW_MS
      ) {
        refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [phase, renew, session]);

  const tokens = useMemo(
    () => ({
      ownerToken: session?.ownerToken ?? "",
      renew,
      viewToken: session?.viewToken ?? "",
    }),
    [renew, session],
  );

  if (session === null) {
    return fallback;
  }
  return (
    <ConvexProvider client={clientFor(session.convexUrl)}>
      <LiveTokensContext value={tokens}>{children}</LiveTokensContext>
    </ConvexProvider>
  );
};
