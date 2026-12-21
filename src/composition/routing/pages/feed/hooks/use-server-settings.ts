"use client";
// The server's settings for this session: loaded once, refreshed by every next-slot lookup, and the spacing between
// posts saved from Activity.
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_SETTINGS } from "@/entities/settings";
import type { Settings } from "@/entities/settings";
import { loadNextSlot, loadSettings, useSetSpacing } from "@/entities/settings/remote";
import { formatMinutes } from "@/modules/time";

export const useServerSettings = () => {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const setSpacing = useSetSpacing();

  useEffect(() => {
    let active = true;
    const load = async () => {
      const outcome = await loadSettings();
      if (active && outcome.ok) {
        setSettings(outcome.value);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  /** The next free hot-hours slot; the answer also carries the current plan. */
  const loadSlot = useCallback(async () => {
    const outcome = await loadNextSlot();
    if (!outcome.ok) {
      return null;
    }
    const { at, schedule } = outcome.value;
    if (schedule !== null) {
      setSettings((current) => ({ ...current, schedule }));
    }
    return at;
  }, []);

  const saveSpacing = useCallback(
    async (spacingMin: number) => {
      const outcome = await setSpacing(spacingMin);
      if (!outcome.ok) {
        toast.error(outcome.message);
        return null;
      }
      const saved = outcome.value;
      setSettings((current) => ({
        ...current,
        schedule: { ...current.schedule, spacingMin: saved },
      }));
      toast(`Scheduled posts keep ${formatMinutes(saved)} apart`);
      return saved;
    },
    [setSpacing],
  );

  return { handleSaveSpacing: saveSpacing, loadSlot, settings };
};
