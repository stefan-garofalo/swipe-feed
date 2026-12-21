"use client";
// One-off notices: a card that was out for regeneration is back, revised; and how connecting X went, read once from
// the address bar after the OAuth round trip.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { takeXReturn } from "@/entities/account/remote";
import type { Card } from "@/entities/feed";
import { haptic } from "@/modules/device";

interface Seen {
  readonly cards: readonly Card[];
  /** Cards that were out for regeneration in the previous live result (null before the first one). */
  readonly waiting: ReadonlySet<string> | null;
}

const waitingIds = (cards: readonly Card[]) =>
  new Set(cards.filter((card) => card.regen !== null).map((card) => card.id));

export const useFeedNotices = (cards: readonly Card[], ready: boolean) => {
  const [seen, setSeen] = useState<Seen>({ cards, waiting: null });
  const [revised, setRevised] = useState<readonly Card[]>([]);

  // Compare each live result with the one before it, during render (no effect needed to derive it).
  if (ready && seen.cards !== cards) {
    const before = seen.waiting;
    setSeen({ cards, waiting: waitingIds(cards) });
    const landed =
      before === null
        ? []
        : cards.filter((card) => before.has(card.id) && card.regen === null && card.edited);
    if (landed.length > 0) {
      setRevised(landed);
    }
  }

  // Toasts and haptics live outside React: announce each landing once.
  useEffect(() => {
    for (const card of revised) {
      haptic("commit");
      toast(`#${card.num ?? ""} is back, revised`, { duration: 3500, id: `revised:${card.id}` });
    }
  }, [revised]);

  useEffect(() => {
    const back = takeXReturn();
    const timer = window.setTimeout(() => {
      if (back?.ok === true) {
        toast.success(back.message, { duration: 4000 });
      } else if (back !== null) {
        toast.error(back.message, { duration: 7000 });
      }
    }, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
};
