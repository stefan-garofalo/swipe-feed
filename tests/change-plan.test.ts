import { fullRewritePlan, keepAllPlan, planAsJson } from "@convex/lib/change-plan";
import type { ChangePlan, PartPlan } from "@convex/lib/change-plan";
import { jsonOf, recordOf } from "@convex/lib/json";
import type { Json } from "@convex/lib/json";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cards, decide, upsert } from "@/server/features/feed/operations";
import { activity, claim, pending, report } from "@/server/features/requests/operations";
import { testApp } from "./support/app";
import type { TestApp, TestConvex } from "./support/app";
import { addMedia, addMediaWithEtag, clock, rome } from "./support/convex";
import { refusal, runFeed } from "./support/feed";
import { must } from "./support/publish";

let app: TestApp;
let t: TestConvex;
let run: ReturnType<typeof runFeed>;
let refused: ReturnType<typeof refusal>;

const part = (action: PartPlan["action"], reason: string): PartPlan => ({ action, reason });

const piece = (num: number, extra: Readonly<Record<string, Json>> = {}) => ({
  alts: ["Caption 1 wording", "especially caption 2 is good", "Caption 3 humans vs agents"],
  caption: "",
  created: new Date(rome("2026-12-21", "09:00") + num * 60_000).toISOString(),
  id: `p${num}`,
  kind: "still",
  media: `m/p${num}.png`,
  num,
  numbers: "notes",
  source: "src",
  title: `Piece ${num}`,
  version: 1,
  ...extra,
});

const draft = async (id: string) => {
  const list = await run(cards);
  const found = list.find((item) => item.id === id);
  return found !== undefined && "edited" in found ? found : undefined;
};

const sendBack = async (
  id = "p1",
  note = "not bad. especially caption 2 is good on this i assume. just drop the wording humans vs agents and regenerate the image to lean more towards caption 2",
) => {
  const sent = await run(decide({ action: "edit", id, note }));
  return must(sent.requestId, "edit answered no request id");
};

/** Real-case plan: keep caption 2; rewrite caption 1/3 and image; keep the rest. */
const realCasePlan = (): ChangePlan => ({
  alts: [
    part("rewrite", "drop humans vs agents"),
    part("keep", "praised as good"),
    part("rewrite", "drop humans vs agents"),
  ],
  aspect: part("keep", "unmentioned"),
  caption: part("keep", "unmentioned"),
  image: part("rewrite", "lean more towards caption 2"),
  kind: part("keep", "unmentioned"),
  numbers: part("keep", "unmentioned"),
  quote: part("keep", "unmentioned"),
  source: part("keep", "unmentioned"),
  thumb: part("keep", "unmentioned"),
  title: part("keep", "unmentioned"),
});

describe("regeneration change plan", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    app = testApp();
    ({ t } = app);
    run = runFeed(app);
    refused = refusal(app);
    await addMedia(t, "m/p1.png", "m/p1b.png", "m/p1c.png");
    await run(upsert([piece(1)]));
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  it("pending exposes the note, numbered captions, and planRequired", async () => {
    const requestId = await sendBack();
    const { requests } = await run(pending);
    const row = requests.find((request) => request.id === requestId);
    expect(row?.planRequired).toBeTruthy();
    expect(row?.card.note).toMatch(/caption 2/u);
    expect(row?.card.parts?.alts).toStrictEqual([
      { n: 1, text: "Caption 1 wording" },
      { n: 2, text: "especially caption 2 is good" },
      { n: 3, text: "Caption 3 humans vs agents" },
    ]);
    expect(row?.card.parts?.title).toBe("Piece 1");
  });

  it("refuses a publish without a change plan while a planRequired edit is open", async () => {
    await sendBack();
    const r = await refused(upsert([piece(1, { version: 2 })]));
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/change plan required/u);
  });

  it("refuses when a kept caption is moved to another slot (real case)", async () => {
    await sendBack();
    const r = await refused(
      upsert([
        piece(1, {
          alts: ["especially caption 2 is good", "brand new slot 2", "rewritten three"],
          changePlan: planAsJson(realCasePlan()),
          media: "m/p1b.png",
          title: "Piece 1",
          version: 2,
        }),
      ]),
    );
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/caption 2 was kept but changed/u);
  });

  it("accepts the real case when caption 2 stays in place and the image changes", async () => {
    await sendBack();
    const synced = await run(
      upsert([
        piece(1, {
          alts: [
            "Caption 1 without humans vs agents",
            "especially caption 2 is good",
            "Caption 3 without that wording",
          ],
          changePlan: planAsJson(realCasePlan()),
          media: "m/p1b.png",
          version: 2,
        }),
      ]),
    );
    expect(synced.landed).toBe(1);
    const back = await draft("p1");
    expect(back).toMatchObject({ edited: true });
    if (back === undefined || !("revision" in back) || back.revision === null) {
      throw new Error("expected revision summary");
    }
    expect(back.revision.changed).toStrictEqual(["image", "caption 1", "caption 3"]);
    expect(back.revision.kept.includes("title")).toBeTruthy();
    expect(back.revision.kept.includes("caption 2")).toBeTruthy();
  });

  it("treats a re-upload of the same image bytes (same etag, new key) as unchanged", async () => {
    await addMediaWithEtag(t, "m/p1-same.png", "etag-m/p1.png");
    await sendBack();
    const plan = realCasePlan();
    const r = await refused(
      upsert([
        piece(1, {
          alts: [
            "Caption 1 without humans vs agents",
            "especially caption 2 is good",
            "Caption 3 without that wording",
          ],
          changePlan: planAsJson({ ...plan, image: part("rewrite", "new image") }),
          media: "m/p1-same.png",
          version: 2,
        }),
      ]),
    );
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/image was marked rewrite but did not change/u);
  });

  it("refuses when a part marked edit comes back unchanged", async () => {
    await sendBack();
    const plan = keepAllPlan(
      {
        alts: ["Caption 1 wording", "especially caption 2 is good", "Caption 3 humans vs agents"],
        aspect: null,
        caption: "",
        kind: "still",
        media: "m/p1.png",
        numbers: "notes",
        quote: null,
        source: "src",
        thumb: null,
        title: "Piece 1",
      },
      "baseline",
    );
    const edited: ChangePlan = {
      ...plan,
      title: part("edit", "title needs a tweak"),
    };
    const r = await refused(upsert([piece(1, { changePlan: planAsJson(edited), version: 2 })]));
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/title was marked edit but did not change/u);
  });

  it("allows a deliberate full rewrite when every part is marked rewrite", async () => {
    await sendBack();
    const baseline = {
      alts: ["Caption 1 wording", "especially caption 2 is good", "Caption 3 humans vs agents"],
      aspect: null,
      caption: "",
      kind: "still",
      media: "m/p1.png",
      numbers: "notes",
      quote: null,
      source: "src",
      thumb: null,
      title: "Piece 1",
    };
    const plan = fullRewritePlan(baseline, "all of it is bad");
    const synced = await run(
      upsert([
        piece(1, {
          alts: ["New A", "New B"],
          aspect: 1.5,
          caption: "New caption",
          changePlan: planAsJson({
            ...plan,
            alts: [part("rewrite", "all of it is bad"), part("rewrite", "all of it is bad")],
          }),
          kind: "video",
          media: "m/p1b.png",
          numbers: "new notes",
          quote: { handle: "x", name: "X", text: "q", url: "https://x.com/x/status/1" },
          source: "new src",
          thumb: "m/p1c.png",
          title: "New title",
          version: 2,
        }),
      ]),
    );
    expect(synced.landed).toBe(1);
    await expect(draft("p1")).resolves.toMatchObject({
      edited: true,
      title: "New title",
    });
  });

  it("still requires a plan for a note-less (images-only) edit request", async () => {
    await addMedia(t, "refs/2026-12-21/a.jpg");
    const sent = await run(
      decide({ action: "edit", id: "p1", images: ["refs/2026-12-21/a.jpg"], note: "" }),
    );
    const requestId = must(sent.requestId, "edit");
    const { requests } = await run(pending);
    expect(requests.find((row) => row.id === requestId)?.planRequired).toBeTruthy();
    const r = await refused(upsert([piece(1, { version: 2 })]));
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/change plan required/u);
  });

  it("leaves ordinary publishes without an open regeneration unchanged", async () => {
    const synced = await run(upsert([piece(1, { caption: "tweaked", version: 2 })]));
    expect(synced).toMatchObject({ landed: 0, ok: true, updated: 1 });
    await expect(draft("p1")).resolves.toMatchObject({
      caption: "tweaked",
      edited: false,
      revision: null,
    });
  });

  it("grandfathers legacy open edits that lack planRequired", async () => {
    await sendBack();
    const rows = await run(activity);
    const edit = rows.find((row) => row.kind === "edit" && row.status === "queued");
    const requestId = must(edit?.id, "edit row");
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("requests")
        .withIndex("byId", (q) => q.eq("id", requestId))
        .unique();
      if (row === null) {
        throw new Error("missing request");
      }
      const payload = recordOf(jsonOf(row.payload));
      const rest: Record<string, Json> = {};
      for (const [key, value] of Object.entries(payload)) {
        if (key === "planRequired" || key === "baseline") {
          continue;
        }
        rest[key] = value;
      }
      await ctx.db.patch(row._id, { payload: rest });
    });
    await run(claim(requestId));
    const synced = await run(upsert([piece(1, { caption: "legacy path", version: 2 })]));
    expect(synced.landed).toBe(1);
  });

  it("ack done without a publish still lands (no plan on ack)", async () => {
    const requestId = await sendBack();
    await run(report({ id: requestId, result: "left as-is", status: "done" }));
    await expect(draft("p1")).resolves.toMatchObject({ edited: true, regen: null });
  });
});
