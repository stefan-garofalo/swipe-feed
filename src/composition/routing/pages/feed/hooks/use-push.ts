"use client";
// Web Push on this device: the service worker registers at start, the switch turns notifications on and off.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { PushState } from "@/entities/account";
import { checkPush, disablePush, enablePush, registerWorker } from "@/entities/account/remote";

export const usePush = () => {
  const [push, setPush] = useState<PushState>({ kind: "checking" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const start = async () => {
      await registerWorker();
      const state = await checkPush();
      if (active) {
        setPush(state);
      }
    };
    void start();
    return () => {
      active = false;
    };
  }, []);

  const toggle = async (on: boolean) => {
    setBusy(true);
    const outcome = await (on ? enablePush() : disablePush());
    setBusy(false);
    if (outcome.ok) {
      setPush(outcome.value);
      if (outcome.value.kind === "on" || !on) {
        toast(on ? "Push notifications on" : "Push notifications off");
      }
      return;
    }
    toast.error(outcome.message);
    setPush(await checkPush());
  };

  return { busy, push, toggle };
};
