// One place to read the time. Tests move it with vi.setSystemTime (fake Date), which Convex functions see too.
import { setTimeout as delay } from "node:timers/promises";

export const nowMs = () => Date.now();
export const now = () => new Date(nowMs());
export const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);
export const sleep = async (ms: number) => {
  await delay(ms);
};
