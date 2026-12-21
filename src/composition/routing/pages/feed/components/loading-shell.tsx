// The feed before its first live result: the same frame as the real screen (bar, card, thumb bar), so nothing moves
// when the cards arrive.
import { Skeleton } from "@/ui/skeleton";

/** The deck's frame: a card and the thumb bar. */
export const DeckSkeleton = () => (
  <div aria-busy="true" className="flex min-h-0 flex-1 flex-col" data-testid="deck-loading">
    <div className="relative mx-2 min-h-0 flex-1">
      <Skeleton className="absolute inset-0 rounded-3xl" />
    </div>
    <div className="flex shrink-0 items-center justify-center gap-5 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
      <Skeleton className="size-16 rounded-full" />
      <Skeleton className="size-14 rounded-full" />
      <Skeleton className="size-14 rounded-full" />
      <Skeleton className="size-16 rounded-full" />
    </div>
  </div>
);

/** The whole screen while the live connection starts. */
export const LoadingShell = () => (
  <div
    aria-busy="true"
    className="fixed inset-0 flex h-[var(--app-h,100dvh)] flex-col bg-background"
    data-testid="app-shell"
  >
    <div className="mx-auto flex size-full max-w-xl flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 pt-[env(safe-area-inset-top,0px)]">
        <Skeleton className="h-6 w-20" />
        <span className="flex-1" />
        <Skeleton className="size-9 rounded-full" />
        <Skeleton className="size-9 rounded-full" />
        <Skeleton className="size-9 rounded-full" />
      </div>
      <DeckSkeleton />
    </div>
  </div>
);
