import { describe, expect, it } from "vitest";
import {
  clampToWindow,
  inWindow,
  minuteOfDay,
  nextSlot,
  offsetMs,
  zonedToUtc,
} from "@convex/lib/schedule/slots";
import type { HotHours } from "@convex/lib/schedule/slots";
import { rome } from "./support/convex";

const W: HotHours = {
  end: 19 * 60,
  spacingMs: 150 * 60_000,
  start: 15 * 60,
  timeZone: "Europe/Rome",
};
const H = 3_600_000;
const M = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

describe("time zone math", () => {
  it("knows Rome is +1 in winter and +2 in summer", () => {
    expect(offsetMs(Date.parse("2026-12-21T12:00:00Z"), "Europe/Rome")).toBe(H);
    expect(offsetMs(Date.parse("2026-07-01T12:00:00Z"), "Europe/Rome")).toBe(2 * H);
  });

  it("turns Rome wall time into UTC across both DST changes", () => {
    expect(at(zonedToUtc(2026, 12, 21, 15 * 60, "Europe/Rome"))).toBe("2026-12-21T14:00:00.000Z");
    expect(at(zonedToUtc(2026, 7, 1, 15 * 60, "Europe/Rome"))).toBe("2026-07-01T13:00:00.000Z");
    // DST starts that night
    expect(at(zonedToUtc(2026, 3, 29, 15 * 60, "Europe/Rome"))).toBe("2026-03-29T13:00:00.000Z");
    // DST ends that night
    expect(at(zonedToUtc(2026, 10, 25, 15 * 60, "Europe/Rome"))).toBe("2026-10-25T14:00:00.000Z");
  });

  it("treats 19:00 as inside the window and 19:01 as outside", () => {
    expect(inWindow(rome("2026-12-21", "19:00"), W)).toBeTruthy();
    expect(inWindow(rome("2026-12-21", "19:01"), W)).toBeFalsy();
    expect(inWindow(rome("2026-12-21", "14:59"), W)).toBeFalsy();
    expect(minuteOfDay(rome("2026-12-21", "15:30"), "Europe/Rome")).toBe(930);
  });

  it("clamps before the window to today, after it to tomorrow", () => {
    expect(at(clampToWindow(rome("2026-12-21", "09:00"), W))).toBe(at(rome("2026-12-21", "15:00")));
    expect(at(clampToWindow(rome("2026-12-21", "23:30"), W))).toBe(at(rome("2026-12-22", "15:00")));
    expect(at(clampToWindow(rome("2026-12-21", "00:30"), W))).toBe(at(rome("2026-12-21", "15:00")));
  });
});

describe(nextSlot, () => {
  it("morning with nothing queued: today at 15:00", () => {
    expect(at(nextSlot({ after: rome("2026-12-21", "10:12"), occupied: [], window: W }))).toBe(
      at(rome("2026-12-21", "15:00")),
    );
  });

  it("inside the window with nothing recent: now, rounded up to 5 minutes", () => {
    expect(at(nextSlot({ after: rome("2026-12-21", "16:02"), occupied: [], window: W }))).toBe(
      at(rome("2026-12-21", "16:05")),
    );
  });

  it("never at night: after 19:00 goes to tomorrow 15:00", () => {
    expect(at(nextSlot({ after: rome("2026-12-21", "19:30"), occupied: [], window: W }))).toBe(
      at(rome("2026-12-22", "15:00")),
    );
    expect(at(nextSlot({ after: rome("2026-12-21", "02:00"), occupied: [], window: W }))).toBe(
      at(rome("2026-12-21", "15:00")),
    );
  });

  it("keeps 150 minutes from the last post", () => {
    const last = rome("2026-12-21", "15:00");
    expect(at(nextSlot({ after: rome("2026-12-21", "15:10"), occupied: [last], window: W }))).toBe(
      at(rome("2026-12-21", "17:30")),
    );
  });

  it("fills a day with two posts, then rolls to the next day", () => {
    const occ: number[] = [];
    const after = rome("2026-12-21", "08:00");
    for (let i = 0; i < 5; i += 1) {
      occ.push(nextSlot({ after, occupied: occ, window: W }));
    }
    expect(occ.map(at)).toStrictEqual(
      [
        rome("2026-12-21", "15:00"),
        rome("2026-12-21", "17:30"),
        rome("2026-12-22", "15:00"),
        rome("2026-12-22", "17:30"),
        rome("2026-12-23", "15:00"),
      ].map(at),
    );
  });

  it("a slot that would land after 19:00 moves to the next day", () => {
    // + 150 min = 19:30
    const last = rome("2026-12-21", "17:00");
    expect(at(nextSlot({ after: rome("2026-12-21", "17:05"), occupied: [last], window: W }))).toBe(
      at(rome("2026-12-22", "15:00")),
    );
  });

  it("respects posts scheduled later, not only earlier", () => {
    // tomorrow 16:00 is taken; 15:00 is too close (60 min), so the first free time is 18:30
    const occ = [rome("2026-12-22", "16:00")];
    expect(at(nextSlot({ after: rome("2026-12-21", "20:00"), occupied: occ, window: W }))).toBe(
      at(rome("2026-12-22", "18:30")),
    );
  });

  it("a post at the edge of yesterday does not block today", () => {
    const occ = [rome("2026-12-20", "19:00")];
    expect(at(nextSlot({ after: rome("2026-12-21", "09:00"), occupied: occ, window: W }))).toBe(
      at(rome("2026-12-21", "15:00")),
    );
  });

  it("honours a different spacing", () => {
    const w = { ...W, spacingMs: 120 * M };
    expect(
      at(
        nextSlot({
          after: rome("2026-12-21", "15:01"),
          occupied: [rome("2026-12-21", "15:00")],
          window: w,
        }),
      ),
    ).toBe(at(rome("2026-12-21", "17:00")));
  });

  it("uses summer time in July", () => {
    expect(
      at(nextSlot({ after: Date.parse("2026-07-01T06:00:00Z"), occupied: [], window: W })),
    ).toBe("2026-07-01T13:00:00.000Z");
  });

  it("every slot it hands out is in the window and spaced, for random inputs", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    for (let k = 0; k < 200; k += 1) {
      const after =
        rome("2026-12-21", "00:00") + Math.floor(rnd() * 5 * 24) * H + Math.floor(rnd() * 60) * M;
      const occ = Array.from(
        { length: Math.floor(rnd() * 6) },
        () => after + Math.floor((rnd() - 0.3) * 72 * H),
      );
      const s = nextSlot({ after, occupied: occ, window: W });
      expect(s).toBeGreaterThanOrEqual(after);
      expect(inWindow(s, W)).toBeTruthy();
      for (const o of occ) {
        expect(Math.abs(s - o)).toBeGreaterThanOrEqual(W.spacingMs);
      }
    }
  });
});
