// Hot hours applied to the stored queue: which times are taken, and when the next auto-scheduled post may go out.
import { api } from "../../../convex/_generated/api";
import type { Backend } from "../backend";
import { nowMs } from "../clock";
import { env } from "../env";
import { nextSlot } from "./hot-hours";
import type { HotHours } from "./hot-hours";

export const SPACING_RANGE: [number, number] = [30, 360];
const FAR_MS = 60 * 24 * 3600e3;

const validSpacing = (value: number | null | undefined): value is number =>
  Number.isInteger(value) && Number(value) >= SPACING_RANGE[0] && Number(value) <= SPACING_RANGE[1];

/** Spacing set in the Activity sheet wins over MIN_POST_SPACING_MINUTES. */
export const spacingMin = async (backend: Backend) => {
  const { spacingMin: stored } = await backend.query(api.schedule.state, {});
  return validSpacing(stored) ? stored : env.spacingMin;
};

const windowFor = (spacing: number): HotHours => ({
  end: env.windowEnd,
  spacingMs: spacing * 60_000,
  start: env.windowStart,
  timeZone: env.timeZone,
});

export const hotHours = async (backend: Backend): Promise<HotHours> =>
  windowFor(await spacingMin(backend));

/** Start times taken by posts and threads, the last one that went out, and the window, excluding one request. */
export const scheduleState = async (backend: Backend, excludeId?: string | null) => {
  const state = await backend.query(api.schedule.state, excludeId ? { excludeId } : {});
  const window = windowFor(validSpacing(state.spacingMin) ? state.spacingMin : env.spacingMin);
  return { lastPosted: state.lastPosted, occupied: state.occupied, window };
};

export const nextAutoSlot = async (
  backend: Backend,
  excludeId?: string | null,
  after = nowMs() + env.postNowHoldMs,
) => {
  const { occupied, window } = await scheduleState(backend, excludeId);
  return nextSlot({ after, occupied, window });
};

export interface When {
  mode: "at" | "auto" | "now";
  runAt: number;
}

/**
 * The run time for a post or thread the owner just approved.
 * when: 'auto' (default in the app) = next hot-hours slot; 'at' = scheduleAt as given; 'now' = after the short undo hold.
 * Old clients send only scheduleAt (or nothing for now).
 */
export const resolveWhen = async (
  backend: Backend,
  body: { scheduleAt?: unknown; when?: unknown },
  excludeId?: string | null,
): Promise<When | { error: string }> => {
  const asked =
    body.when === "auto" || body.when === "at" || body.when === "now" ? body.when : null;
  const mode = asked ?? (body.scheduleAt ? "at" : "now");
  if (mode === "now") {
    return { mode, runAt: nowMs() + env.postNowHoldMs };
  }
  if (mode === "auto") {
    return { mode, runAt: await nextAutoSlot(backend, excludeId) };
  }
  const at = new Date(String(body.scheduleAt ?? "")).getTime();
  if (Number.isNaN(at)) {
    return { error: "bad schedule time" };
  }
  if (at - nowMs() > FAR_MS) {
    return { error: "that time is more than 60 days out, check the year" };
  }
  return { mode, runAt: at };
};
