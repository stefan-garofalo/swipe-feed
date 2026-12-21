"use client";
// The swipe feed, full screen and edge to edge: the top bar under the status bar, the health warnings, the deck (or
// the desktop grid) with the thumb bar above the home indicator, and every sheet. Live data comes straight from
// Convex; this template only wires the features together. On wide screens the deck keeps a phone-width column.
import { LiveProvider } from "@/composition/providers";
import { xSummary } from "@/entities/account";
import { HealthBadges, HealthBanner } from "@/features/health";
import type { Card } from "@/entities/feed";
import { useFullScreenGuard, useStandalone } from "@/modules/device";
import { cn } from "@/ui/utils";
import { FeedMain } from "./components/feed-main";
import { FeedSheets } from "./components/feed-sheets";
import { LoadingShell } from "./components/loading-shell";
import { TopBar } from "./components/top-bar";
import { useFeedPage } from "./hooks/use-feed-page";

/** Cards to review, and cards out for regeneration (they wait at the end of the deck). */
const countOf = (cards: readonly Card[]) => {
  const rework = cards.filter((card) => card.regen !== null).length;
  return { ready: cards.length - rework, rework };
};

const FeedApp = () => {
  useFullScreenGuard();
  const standalone = useStandalone();
  const page = useFeedPage();
  const { status, x } = page;
  const summary = xSummary(x);
  return (
    <div
      className="fixed inset-0 flex h-[var(--app-h,100dvh)] flex-col overflow-hidden bg-background"
      data-standalone={standalone}
      data-testid="app-shell"
    >
      <div
        className={cn(
          "mx-auto flex size-full flex-col pr-[env(safe-area-inset-right,0px)] pl-[env(safe-area-inset-left,0px)]",
          !page.grid.shown && "max-w-xl",
        )}
      >
        <TopBar
          activityDot={page.activityDot}
          badges={
            <HealthBadges
              agentAt={status?.agent?.at ?? null}
              dryRun={x.dryRun}
              online={page.online}
            />
          }
          connectX={
            summary.needsAttention
              ? {
                  label: summary.action === "reconnect" ? "Reconnect X" : "Connect X",
                  onPress: page.handleConnectX,
                }
              : null
          }
          count={countOf(page.cards)}
          grid={page.grid.toggle}
          onActivity={page.handleOpenActivity}
          onBatch={page.handleOpenBatch}
          onSkipped={page.handleOpenSkipped}
        />
        {status !== null && (
          <HealthBanner status={status} webhook={page.server.settings.webhook} x={x} />
        )}
        <FeedMain page={page} />
      </div>
      <FeedSheets page={page} />
    </div>
  );
};

export const FeedScreen = () => (
  <LiveProvider fallback={<LoadingShell />}>
    <FeedApp />
  </LiveProvider>
);
