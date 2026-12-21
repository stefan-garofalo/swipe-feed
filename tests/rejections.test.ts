import { beforeEach, describe, expect, it } from "vitest";
import type { Backend } from "@/lib/backend";
import { decide, restore, skipped, upsertItems } from "@/lib/feed/items";
import { agentListRejections, agentSettleRejections, saveRejection } from "@/lib/feed/rejections";
import type { JsonRecord } from "@/lib/json";
import { addMedia as storeMedia, body, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

let db: Backend;
let t: TestConvex;
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number, extra: JsonRecord = {}) => ({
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
  ...extra,
});

describe("rejection reasons", () => {
  beforeEach(async () => {
    ({ backend: db, t } = testBackend());
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    const seeded = await upsertItems(db, [piece(1), piece(2), piece(3)]);
    if (seeded.status !== 200) {
      throw new Error(`seeding the feed answered ${seeded.status}`);
    }
  });

  it("saves an open reason on a skipped item", async () => {
    await decide(db, { action: "pass", id: "p1" });
    const r = await body(await saveRejection(db, { itemId: "p1", reason: "caption too salesy" }));
    expect(r).toMatchObject({
      ok: true,
      rejection: { itemId: "p1", reason: "caption too salesy", settledAt: null, status: "open" },
      status: 200,
    });
    expect(r.rejection.id).toBeTruthy();
  });

  it("accepts optional reason on decide pass", async () => {
    const r = await body(await decide(db, { action: "pass", id: "p2", reason: "visual is muddy" }));
    expect(r).toMatchObject({ ok: true, rejection: { reason: "visual is muddy", status: "open" } });
  });

  it("lists open rejections with item context for the agent", async () => {
    await decide(db, { action: "pass", id: "p1", reason: "weak hook" });
    await decide(db, { action: "pass", id: "p2", reason: "bad crop" });
    const open = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections")),
    );
    expect(open.status).toBe(200);
    expect(open.rejections).toHaveLength(2);
    expect(open.rejections.map((x: { itemId: string }) => x.itemId).toSorted()).toStrictEqual([
      "p1",
      "p2",
    ]);
    const one = open.rejections.find((x: { itemId: string }) => x.itemId === "p1");
    expect(one).toMatchObject({
      batch: "b1",
      caption: "caption 1",
      numbers: "n1",
      reason: "weak hook",
      source: "src1",
      status: "open",
      title: "T1",
    });
    expect(one.alts).toStrictEqual(["alt 1"]);
  });

  it("settles open reasons and hides them from status=open", async () => {
    const pass = await body(
      await decide(db, { action: "pass", id: "p1", reason: "try a diagram" }),
    );
    const settle = await body(
      await agentSettleRejections(db, {
        ids: [pass.rejection.id],
        note: "updated skill: prefer diagrams for comparisons",
      }),
    );
    expect(settle).toMatchObject({
      ok: true,
      rejections: [
        { settlementNote: "updated skill: prefer diagrams for comparisons", status: "settled" },
      ],
      settled: 1,
    });
    expect(settle.rejections[0].settledAt).toBeTruthy();

    const open = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections?status=open")),
    );
    expect(open.rejections).toHaveLength(0);

    const settled = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections?status=settled")),
    );
    expect(settled.rejections).toMatchObject([{ itemId: "p1" }]);
  });

  it("settles by item id as well as rejection id", async () => {
    await decide(db, { action: "pass", id: "p1", reason: "a" });
    await decide(db, { action: "pass", id: "p2", reason: "b" });
    const r = await body(await agentSettleRejections(db, { ids: ["p1", "p2"], note: "absorbed" }));
    expect(r.settled).toBe(2);
    const open = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections?status=open")),
    );
    expect(open.rejections).toHaveLength(0);
  });

  it("undo clears the reason; re-skip can open a new one", async () => {
    await decide(db, { action: "pass", id: "p1", reason: "first" });
    await decide(db, { action: "undo", id: "p1" });
    const afterUndo = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections?status=all")),
    );
    expect(afterUndo.rejections).toHaveLength(0);

    await decide(db, { action: "pass", id: "p1", reason: "second take" });
    const open = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections")),
    );
    expect(open.rejections).toHaveLength(1);
    expect(open.rejections[0]).toMatchObject({ reason: "second take", status: "open" });
  });

  it("restore clears the reason; skipped list includes rejection state", async () => {
    await decide(db, { action: "pass", id: "p1", reason: "nope" });
    const s = await body(await skipped(db, new URL("http://x/api/skipped")));
    expect(s.items[0].rejection).toMatchObject({ reason: "nope", status: "open" });

    await restore(db, { id: "p1" });
    const all = await body(
      await agentListRejections(db, new URL("http://x/api/agent/rejections?status=all")),
    );
    expect(all.rejections).toHaveLength(0);
  });

  it("editing a settled reason reopens it as open", async () => {
    await decide(db, { action: "pass", id: "p1", reason: "old" });
    await agentSettleRejections(db, { ids: ["p1"], note: "done" });
    const r = await body(await saveRejection(db, { itemId: "p1", reason: "still wrong" }));
    expect(r.rejection).toMatchObject({
      reason: "still wrong",
      settlementNote: null,
      status: "open",
    });
    expect(r.rejection.settledAt).toBeNull();
  });

  it("refuses a reason on an undecided item", async () => {
    const r = await body(await saveRejection(db, { itemId: "p1", reason: "too soon" }));
    expect(r.status).toBe(409);
  });
});
