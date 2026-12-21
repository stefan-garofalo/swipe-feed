// Haptic-like feedback for gestures and decisions. Android browsers vibrate; iOS Safari has no web vibration API, so
// there it stays silent and the visual feedback carries the moment.
export type Haptic = "commit" | "light" | "warning";

const PATTERNS = new Map<Haptic, number[]>([
  ["commit", [12]],
  ["light", [6]],
  ["warning", [10, 40, 10]],
]);

export const haptic = (kind: Haptic) => {
  if (!("vibrate" in navigator)) {
    return;
  }
  navigator.vibrate(PATTERNS.get(kind) ?? [8]);
};
