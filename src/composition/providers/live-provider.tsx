"use client";
// The live Convex connection for signed-in pages, authenticated with the owner's short-lived tokens.
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/integrations/convex";
import { loadLiveSession } from "@/entities/session/remote";

interface LiveProviderProps {
  readonly children: ReactNode;
  /** Shown until the first token pair arrives. */
  readonly fallback: ReactNode;
}

export const LiveProvider = ({ children, fallback }: LiveProviderProps) => (
  <LiveSessionProvider fallback={fallback} load={loadLiveSession}>
    {children}
  </LiveSessionProvider>
);
