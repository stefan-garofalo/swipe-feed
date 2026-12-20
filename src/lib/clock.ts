// One place to read the time, so tests can move it.
let offsetMs = 0;
let fixed: number | null = null;
export const nowMs = () => (fixed ?? Date.now()) + offsetMs;
export const now = () => new Date(nowMs());
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const clock = {
  set(at: Date | number | null) { fixed = at == null ? null : +at; offsetMs = 0; },
  advance(ms: number) { offsetMs += ms; },
  reset() { fixed = null; offsetMs = 0; },
};
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
