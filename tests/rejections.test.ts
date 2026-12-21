import type { Json } from "@convex/lib/json";
import { beforeEach, describe, expect, it } from "vitest";
import { decide, restore, skipped, upsert } from "@/server/features/feed/operations";
import {
  listRejections,
  saveRejection,
  settleRejections,
} from "@/server/features/rejections/operations";
import { agentRejectionsRoute } from "@/server/features/rejections/routes";
import { testApp } from "./support/app";
import type { TestConvex } from "./support/app";
import { addMedia as storeMedia } from "./support/convex";
import { agentRequest, read, refusal, runFeed } from "./support/feed";
import { must } from "./support/publish";

let t: TestConvex;
let run: ReturnType<typeof runFeed>;
let refused: ReturnType<typeof refusal>;
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number) => ({
  alts: [`alt ${n}`],
  aspect: 1,
  batch: "b1",
  caption: `caption ${n}`,
  id: `p${n}`,
  kind: "still",
  media: `m/p${n}.png`,
  num: n,
  numbers: `n${n}`,
  source: `src${n}`,
  title: `T${n}`,
  version: 1,
});

const pass = (id: string, reason?: string) =>
  run(decide(reason === undefined ? { action: "pass", id } : { action: "pass", id, reason }));
const rejectionsWith = (status?: string) =>
  run(listRejections(status === undefined ? {} : { status }));
const settle = (body: Json) => run(settleRejections({ ids: body, note: "absorbed" }));

describe("rejection reasons", () => {
  beforeEach(async () => {
    const app = testApp();
    ({ t } = app);
    run = runFeed(app);
    refused = refusal(app);
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    await run(upsert([piece(1), piece(2), piece(3)]));
  });

  it("saves an open reason on a skipped item", async () => {
    await pass("p1");
    const r = await run(saveRejection({ itemId: "p1", reason: "caption too salesy" }));
    expect(r).toMatchObject({
      ok: true,
      rejection: { itemId: "p1", reason: "caption too salesy", settledAt: null, status: "open" },
    });
    expect(must(r.rejection, "save answered no rejection").id).toBeTruthy();
  });

  it("accepts optional reason on decide pass", async () => {
    const r = await pass("p2", "visual is muddy");
    expect(r).toMatchObject({ ok: true, rejection: { reason: "visual is muddy", status: "open" } });
  });

  it("lists open rejections with item context for the agent", async () => {
    await pass("p1", "weak hook");
    await pass("p2", "bad crop");
    const open = await rejectionsWith();
    expect(open.rejections).toHaveLength(2);
    expect(open.rejections.map((x) => x.itemId).toSorted()).toStrictEqual(["p1", "p2"]);
    const one = open.rejections.find((x) => x.itemId === "p1");
    expect(one).toMatchObject({
      alts: ["alt 1"],
      batch: "b1",
      caption: "caption 1",
      numbers: "n1",
      reason: "weak hook",
      source: "src1",
      status: "open",
      title: "T1",
    });
    expect(one?.alts).toStrictEqual(["alt 1"]);
  });

  it("settles open reasons and hides them from status=open", async () => {
    const passed = await pass("p1", "try a diagram");
    const settled = await run(
      settleRejections({
        ids: [must(passed.rejection, "pass answered no rejection").id],
        note: "updated skill: prefer diagrams for comparisons",
      }),
    );
    expect(settled).toMatchObject({
      ok: true,
      rejections: [
        { settlementNote: "updated skill: prefer diagrams for comparisons", status: "settled" },
      ],
      settled: 1,
    });
    expect(settled.rejections[0]?.settledAt).toBeTruthy();
    await expect(rejectionsWith("open")).resolves.toMatchObject({ rejections: [] });
    await expect(rejectionsWith("settled")).resolves.toMatchObject({
      rejections: [{ itemId: "p1" }],
    });
  });

  it("settles by item id as well as rejection id", async () => {
    await pass("p1", "a");
    await pass("p2", "b");
    const r = await settle(["p1", "p2"]);
    expect(r.settled).toBe(2);
    await expect(rejectionsWith("open")).resolves.toMatchObject({ rejections: [] });
  });

  it("undo clears the reason; re-skip can open a new one", async () => {
    await pass("p1", "first");
    await run(decide({ action: "undo", id: "p1" }));
    await expect(rejectionsWith("all")).resolves.toMatchObject({ rejections: [] });

    await pass("p1", "second take");
    const open = await rejectionsWith();
    expect(open.rejections).toHaveLength(1);
    expect(open.rejections[0]).toMatchObject({ reason: "second take", status: "open" });
  });

  it("restore clears the reason; skipped list includes rejection state", async () => {
    await pass("p1", "nope");
    const s = await run(skipped(0));
    expect(s.items[0]?.rejection).toMatchObject({ reason: "nope", status: "open" });

    await run(restore("p1"));
    await expect(rejectionsWith("all")).resolves.toMatchObject({ rejections: [] });
  });

  it("editing a settled reason reopens it as open", async () => {
    await pass("p1", "old");
    await run(settleRejections({ ids: ["p1"], note: "done" }));
    const r = await run(saveRejection({ itemId: "p1", reason: "still wrong" }));
    expect(r.rejection).toMatchObject({
      reason: "still wrong",
      settledAt: null,
      settlementNote: null,
      status: "open",
    });
  });

  it("refuses a reason on an undecided item", async () => {
    const r = await refused(saveRejection({ itemId: "p1", reason: "too soon" }));
    expect(r.status).toBe(409);
  });

  it("the agent's route reads the status filter from the query string", async () => {
    await pass("p1", "weak hook");
    await run(settleRejections({ ids: ["p1"], note: "done" }));
    const open = await read(
      await run(agentRejectionsRoute(agentRequest("/api/agent/rejections"), {})),
    );
    expect(open).toMatchObject({ body: { rejections: [] }, status: 200 });
    const settled = await read(
      await run(agentRejectionsRoute(agentRequest("/api/agent/rejections?status=settled"), {})),
    );
    expect(settled).toMatchObject({ body: { rejections: [{ itemId: "p1" }] }, status: 200 });
  });
});
