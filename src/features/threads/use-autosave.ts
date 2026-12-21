"use client";
// Thread edits save on their own: text 700 ms after the last keystroke, order changes at once. One save runs at a time;
// edits made meanwhile go out right after it. A failed save says so and stays pending for the next edit or close.
import { useEffect, useRef, useState } from "react";

export type SaveState = "idle" | "saved" | "saving" | "failed";

const TYPING_MS = 700;

export const useAutosave = <A>(save: (value: A) => Promise<boolean>) => {
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef(0);
  const pending = useRef<{ readonly value: A } | null>(null);
  const running = useRef<Promise<void> | null>(null);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  const run = async (): Promise<void> => {
    await running.current;
    const next = pending.current;
    if (next === null) {
      return;
    }
    pending.current = null;
    setState("saving");
    const job = async () => {
      const ok = await save(next.value);
      if (!ok && pending.current === null) {
        pending.current = next;
      }
      setState(ok ? "saved" : "failed");
    };
    running.current = job();
    await running.current;
  };

  return {
    /** Save now whatever is pending; resolves once nothing is in flight. */
    flush: async () => {
      window.clearTimeout(timer.current);
      await run();
    },
    /** A change: saved after the typing pause, or at once. */
    queue: (value: A, now: boolean) => {
      pending.current = { value };
      setState("saving");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => {
          void run();
        },
        now ? 0 : TYPING_MS,
      );
    },
    /** Drop what is pending (the thread was posted with these parts). */
    settle: async () => {
      window.clearTimeout(timer.current);
      pending.current = null;
      await running.current;
    },
    state,
  };
};
