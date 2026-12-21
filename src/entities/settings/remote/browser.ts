"use client";
// The server's settings, as the phone loads them: once at start (GET /api/feed; its cards come live from Convex
// instead), the next free hot-hours slot before a post sheet shows it (GET /api/next-slot), and the gap between
// scheduled posts, which the Activity sheet changes with the owner:setSpacing mutation.
import { useMutation } from "convex/react";
import * as Effect from "effect/Effect";
import { useCallback } from "react";
import { useOwnerWrite } from "@/integrations/convex";
import { getJson, runOutcome } from "@/integrations/effect";
import { api } from "@convex/_generated/api";
import { NextSlotSchema, SettingsSchema } from "../model";

export const loadSettings = () => runOutcome(getJson("/api/feed", SettingsSchema));

export const loadNextSlot = () => runOutcome(getJson("/api/next-slot", NextSlotSchema));

/** Save the gap between scheduled posts; answers the saved value. */
export const useSetSpacing = () => {
  const ownerWrite = useOwnerWrite();
  const setSpacing = useMutation(api.owner.setSpacing);
  return useCallback(
    (spacingMin: number) =>
      runOutcome(
        ownerWrite((token) => setSpacing({ spacingMin, token })).pipe(
          Effect.map((reply) => reply.spacingMin),
        ),
      ),
    [ownerWrite, setSpacing],
  );
};
