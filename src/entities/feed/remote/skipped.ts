// Skipped cards, newest skip first, 50 per page (GET /api/skipped). Not live: the sheet loads a page when it opens.
import * as Effect from "effect/Effect";
import { getJson, runOutcome } from "@/integrations/effect";
import { SkippedPageSchema, skippedCards } from "../model/skipped";

export const loadSkipped = (offset: number) =>
  runOutcome(
    getJson(`/api/skipped?offset=${offset}`, SkippedPageSchema).pipe(
      Effect.map((page) => ({ cards: skippedCards(page.items), total: page.total })),
    ),
  );
