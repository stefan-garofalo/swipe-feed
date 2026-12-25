// Changing the gap between posts re-packs the waiting queue in the same mutation: order kept, hot hours respected, one
// publish timer per post, and nothing the owner or the publisher already settled moves.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { jsonOf, recordOf, stringOf } from "@convex/lib/json";
import { repack } from "@convex/lib/schedule/slots";
import type { HotHours } from "@convex/lib/schedule/slots";
import { SERVER_SECRET, testApp } from "./support/app";
import type { TestConvex } from "./support/app";
import { cfgOf, clock, isoOf, ownerTokenFor, rome, rows, seedPieces } from "./support/convex";

const secret = SERVER_SECRET;
const DAY1 = "2026-12-21";
const DAY2 = "2026-12-22";
const DAY3 = "2026-12-23";
const slot = (day: string, hhmm: string) => isoOf(rome(day, hhmm));

let t: TestConvex;

const approve = async (id: string, when: "at" | "auto" | "now", scheduleAt?: string) => {
  const answer = await t.mutation(api.owner.decide, {
    body: { action: "post", caption: `cap ${id}`, id, scheduleAt: scheduleAt ?? null, when },
    token: ownerTokenFor(),
  });
  if (!("requestId" in answer)) {
    throw new Error(`${id} was not queued`);
  }
  return answer.requestId ?? "";
};

/** Approves these drafts with Schedule, one after another. */
const schedule = async (...ids: string[]) => {
  const requests: string[] = [];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- each approval takes the next slot
    requests.push(await approve(id, "auto"));
  }
  return requests;
};

const setGap = (spacingMin: number) =>
  t.mutation(api.owner.setSpacing, { spacingMin, token: ownerTokenFor() });

/** Every request's time by draft id. */
const times = async () => {
  const requests = await rows(t, "requests");
  return Object.fromEntries(requests.map((row) => [row.itemId ?? "", isoOf(row.runAt ?? 0)]));
};

const patchRequest = (id: string, patch: Partial<Doc<"requests">>) =>
  t.run(async (ctx) => {
    const row = await ctx.db
      .query("requests")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique();
    if (row !== null) {
      await ctx.db.patch(row._id, patch);
    }
  });

/** The publish hand-offs still waiting to fire, as [request id, time]. */
const timers = async () => {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name === "handoff:send" && job.state.kind === "pending")
    .map((job) => [stringOf(recordOf(jsonOf(job.args[0])).requestId), isoOf(job.scheduledTime)])
    .toSorted((left, right) => (left[1] ?? "").localeCompare(right[1] ?? ""));
};

describe("changing the gap between posts", () => {
  beforeEach(async () => {
    clock.set(rome(DAY1, "10:00"));
    ({ t } = testApp());
    await seedPieces(t, 5);
  });
  afterEach(() => {
    clock.reset();
  });

  it("a shorter gap pulls the queue forward, in order, with the decisions", async () => {
    await schedule("p1", "p2", "p3", "p4");
    await expect(times()).resolves.toStrictEqual({
      p1: slot(DAY1, "15:00"),
      p2: slot(DAY1, "17:30"),
      p3: slot(DAY2, "15:00"),
      p4: slot(DAY2, "17:30"),
    });
    await expect(setGap(60)).resolves.toStrictEqual({ ok: true, spacingMin: 60 });
    const moved = {
      p1: slot(DAY1, "15:00"),
      p2: slot(DAY1, "16:00"),
      p3: slot(DAY1, "17:00"),
      p4: slot(DAY1, "18:00"),
    };
    await expect(times()).resolves.toStrictEqual(moved);
    const decisions = await rows(t, "decisions");
    expect(
      Object.fromEntries(decisions.map((row) => [row.itemId ?? "", isoOf(row.scheduleAt ?? 0)])),
    ).toStrictEqual(moved);
  });

  it("a longer gap rolls the queue over to the next days' windows", async () => {
    await setGap(60);
    await schedule("p1", "p2", "p3", "p4", "p5");
    await setGap(180);
    await expect(times()).resolves.toStrictEqual({
      p1: slot(DAY1, "15:00"),
      p2: slot(DAY1, "18:00"),
      p3: slot(DAY2, "15:00"),
      p4: slot(DAY2, "18:00"),
      p5: slot(DAY3, "15:00"),
    });
  });

  it("keeps the order the owner dragged the posts into, not the order of approval", async () => {
    const [a = "", b = "", c = ""] = await schedule("p1", "p2", "p3");
    await t.mutation(api.owner.reorder, { ids: [c, a, b], token: ownerTokenFor() });
    await setGap(60);
    await expect(times()).resolves.toStrictEqual({
      p1: slot(DAY1, "16:00"),
      p2: slot(DAY1, "17:00"),
      p3: slot(DAY1, "15:00"),
    });
  });

  it("replaces each moved post's timer, so none is left at the old time", async () => {
    const [a = "", b = "", c = ""] = await schedule("p1", "p2", "p3");
    await setGap(60);
    await setGap(120);
    await expect(timers()).resolves.toStrictEqual([
      [a, slot(DAY1, "15:00")],
      [b, slot(DAY1, "17:00")],
      [c, slot(DAY1, "19:00")],
    ]);
  });

  it("the same gap again moves nothing, and a refused gap neither", async () => {
    const [a = "", b = ""] = await schedule("p1", "p2");
    await t.mutation(api.owner.requestAction, { action: "cancel", id: a, token: ownerTokenFor() });
    await setGap(150);
    await setGap(5);
    const requests = await rows(t, "requests");
    expect(isoOf(requests.find((row) => row.id === b)?.runAt ?? 0)).toBe(slot(DAY1, "17:30"));
  });

  it("leaves picked times, and spaces the queue around them", async () => {
    await approve("p1", "at", slot(DAY1, "16:00"));
    await approve("p2", "at", slot(DAY1, "21:00"));
    await schedule("p3", "p4");
    await expect(times()).resolves.toMatchObject({
      p3: slot(DAY1, "18:30"),
      p4: slot(DAY2, "15:00"),
    });
    await setGap(60);
    await expect(times()).resolves.toStrictEqual({
      p1: slot(DAY1, "16:00"),
      p2: slot(DAY1, "21:00"),
      p3: slot(DAY1, "17:00"),
      // behind the 21:00 pick before, so still behind it
      p4: slot(DAY2, "15:00"),
    });
  });

  it("leaves everything that is not simply waiting: posted, failed, canceled, handed off, running, retrying, due", async () => {
    const ids = await schedule("p1", "p2", "p3", "p4", "p5");
    const [posted = "", failed = "", waiting = "", running = "", retrying = ""] = ids;
    await patchRequest(posted, { postedAt: rome(DAY1, "15:00"), status: "posted" });
    await patchRequest(failed, { status: "failed" });
    await patchRequest(waiting, { status: "awaiting_owner" });
    await patchRequest(running, { status: "claimed" });
    await patchRequest(retrying, { claimedAt: rome(DAY1, "15:00") });
    const before = await rows(t, "requests");
    await setGap(30);
    await expect(rows(t, "requests")).resolves.toStrictEqual(before);

    // Due: the publisher is about to take it.
    await patchRequest(retrying, { claimedAt: null, runAt: Date.now() });
    const due = await rows(t, "requests");
    await setGap(60);
    await expect(rows(t, "requests")).resolves.toStrictEqual(due);
  });

  it("keeps the new gap from the last post that went out", async () => {
    const [first = ""] = await schedule("p1", "p2");
    clock.set(rome(DAY1, "15:10"));
    await patchRequest(first, { postedAt: rome(DAY1, "15:00"), status: "posted" });
    await setGap(90);
    await expect(times()).resolves.toMatchObject({ p2: slot(DAY1, "16:30") });
  });

  it("the settings route's mutation re-packs too", async () => {
    await schedule("p1", "p2");
    await t.mutation(api.schedule.setSpacing, { cfg: cfgOf(), secret, spacingMin: 60 });
    await expect(times()).resolves.toMatchObject({ p2: slot(DAY1, "16:00") });
    await expect(timers()).resolves.toHaveLength(2);
  });

  it("a moved post whose old timer already ran still gets its new one", async () => {
    const [first = ""] = await schedule("p1");
    const [row] = await rows(t, "requests");
    const job = row?.handoffJob;
    if (job === null || job === undefined) {
      throw new Error("no hand-off stored");
    }
    await t.run((ctx) => ctx.scheduler.cancel(job));
    await approve("p2", "at", slot(DAY1, "15:30"));
    await setGap(30);
    await setGap(60);
    const pending = await timers();
    expect(pending.filter(([id]) => id === first)).toStrictEqual([[first, slot(DAY1, "16:30")]]);
    await expect(t.query(internal.handoff.rememberedUrl, {})).resolves.toBe("https://feed.example");
  });
});

describe(repack, () => {
  const window: HotHours = {
    end: 19 * 60,
    spacingMs: 240 * 60_000,
    start: 15 * 60,
    timeZone: "Europe/Rome",
  };

  it("moves a post behind a fixed time only when it no longer fits in front of it", () => {
    const placed = repack({
      after: rome(DAY1, "10:00"),
      fixed: [rome(DAY1, "17:30")],
      times: [rome(DAY1, "15:00"), rome(DAY2, "15:00")],
      window,
    });
    expect(placed.map(isoOf)).toStrictEqual([slot(DAY2, "15:00"), slot(DAY2, "19:00")]);
  });

  it("keeps the local window across the end of summer time", () => {
    const placed = repack({
      after: rome("2026-10-24", "10:00", "+02:00"),
      fixed: [],
      times: [1, 2, 3].map((n) => rome("2026-10-24", "15:00", "+02:00") + n),
      window: { ...window, spacingMs: 360 * 60_000 },
    });
    expect(placed.map(isoOf)).toStrictEqual([
      "2026-10-24T13:00:00.000Z",
      "2026-10-25T14:00:00.000Z",
      "2026-10-26T14:00:00.000Z",
    ]);
  });
});
