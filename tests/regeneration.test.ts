import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { api } from "@convex/_generated/api";
import type { Json } from "@convex/lib/json";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { keepAllPlan, planAsJson } from "@convex/lib/change-plan";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cards, decide, detail, upsert } from "@/server/features/feed/operations";
import { activity, claim, newBatch, report } from "@/server/features/requests/operations";
import { liveTokens } from "@/server/features/session/operations";
import { SERVER_SECRET, testApp } from "./support/app";
import type { TestApp, TestConvex } from "./support/app";
import { addMedia, clock, rome } from "./support/convex";
import { runFeed } from "./support/feed";
import { must } from "./support/publish";

let app: TestApp;
let t: TestConvex;
let run: ReturnType<typeof runFeed>;

const piece = (num: number, extra: Readonly<Record<string, Json>> = {}) => ({
  caption: `Caption ${num}`,
  created: new Date(rome("2026-12-21", "09:00") + num * 60_000).toISOString(),
  id: `p${num}`,
  kind: "still",
  media: `m/p${num}.png`,
  num,
  title: `Piece ${num}`,
  version: 1,
  ...extra,
});

const card = async (id: string) => {
  const list = await run(cards);
  return list.find((item) => item.id === id);
};
const ids = async () => {
  const list = await run(cards);
  return list.map((item) => item.id);
};
const firstId = async () => {
  const list = await ids();
  return list[0];
};

const sendBack = async (id = "p1", note = "lighter background") => {
  const sent = await run(decide({ action: "edit", id, note }));
  return must(sent.requestId, "edit answered no request id");
};

/** The public functions every Convex module exports, with the argument names they declare. */
const FunctionArgs = Schema.fromJsonString(
  Schema.Struct({
    value: Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
  }),
);
const decodeArgs = Schema.decodeUnknownSync(FunctionArgs);
const convexModules = import.meta.glob("../convex/**/*.ts");

/** A function registered with `query` / `mutation` / `action` (public) or their internal twins. */
interface Registered {
  readonly exportArgs: () => string;
  readonly isPublic?: boolean;
}

const isRegistered = Schema.is(
  Schema.declare(
    (input): input is Registered =>
      Predicate.hasProperty(input, "exportArgs") && Predicate.isFunction(input.exportArgs),
  ),
);
const decodeModule = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

/** Every public function of the modules `api.d.ts` lists, with the arguments it requires. */
const publicFunctions = async () => {
  const source = readFileSync(new URL("../convex/_generated/api.d.ts", import.meta.url), "utf-8");
  const paths = [
    ...source.matchAll(/import type \* as \w+ from "\.\.\/(?<path>[\w/.-]+)\.js";/gu),
  ].map((match) => match.groups?.path ?? "");
  const modules = await Promise.all(
    paths.map(async (path) => {
      const load = convexModules[`../convex/${path}.ts`];
      return { exports: decodeModule(load === undefined ? {} : await load()), path };
    }),
  );
  return modules.flatMap(({ exports, path }) =>
    Object.entries(exports).flatMap(([name, value]) => {
      if (!(isRegistered(value) && value.isPublic === true)) {
        return [];
      }
      const declared = decodeArgs(value.exportArgs());
      const required = Object.entries(declared.value).filter(([, field]) => !field.optional);
      return [{ args: required.map(([arg]) => arg), name: `${path}.${name}` }];
    }),
  );
};

describe("regeneration", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    app = testApp();
    ({ t } = app);
    run = runFeed(app);
    await addMedia(t, "m/p1.png", "m/p2.png", "m/p3.png", "m/p1b.png");
    await run(upsert([piece(1), piece(2), piece(3)]));
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("a card sent back for regeneration", () => {
    it("stays in the feed, last, with the guidance note and a live status", async () => {
      const requestId = await sendBack("p3");
      await expect(ids()).resolves.toStrictEqual(["p2", "p1", "p3"]);
      const regenerating = await card("p3");
      expect(regenerating?.regen).toMatchObject({
        note: "lighter background",
        requestId,
        status: "queued",
      });
    });

    it("shows In progress once the agent claims it, live through the view query", async () => {
      const requestId = await sendBack();
      await run(claim(requestId));
      const { token } = await run(liveTokens);
      const live = await t.query(api.live.feed, { token });
      expect(live.items.find((item) => item.id === "p1")?.regen?.status).toBe("claimed");
    });
  });

  describe("a regenerated card comes back to the top of the swipe queue", () => {
    it("when the agent marks the request done without a new version", async () => {
      const requestId = await sendBack();
      clock.advance(60_000);
      await expect(
        run(report({ id: requestId, result: "reworked", status: "done" })),
      ).resolves.toMatchObject({ ok: true });
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({ edited: true, regen: null });
    });

    it("when the agent republishes the same version after picking the request up", async () => {
      const requestId = await sendBack();
      await run(claim(requestId));
      clock.advance(60_000);
      const baseline = {
        alts: [],
        aspect: null,
        caption: "Caption 1",
        kind: "still",
        media: "m/p1.png",
        numbers: "",
        quote: null,
        source: "",
        thumb: null,
        title: "Piece 1",
      };
      const synced = await run(
        upsert([piece(1, { changePlan: planAsJson(keepAllPlan(baseline)) })]),
      );
      expect(synced.landed).toBe(1);
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({ edited: true });
    });

    it("when the agent republishes a new version", async () => {
      await sendBack();
      clock.advance(60_000);
      const keep = { action: "keep" as const, reason: "unmentioned" };
      const rewrite = { action: "rewrite" as const, reason: "new take" };
      await run(
        upsert([
          piece(1, {
            caption: "New take",
            changePlan: {
              alts: [],
              aspect: keep,
              caption: rewrite,
              image: rewrite,
              kind: keep,
              numbers: keep,
              quote: keep,
              source: keep,
              thumb: keep,
              title: keep,
            },
            media: "m/p1b.png",
            version: 2,
          }),
        ]),
      );
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({
        caption: "New take",
        edited: true,
        regen: null,
        version: 2,
      });
    });

    it("but an unchanged publish --all before anyone picked it up keeps the request open", async () => {
      await sendBack();
      const baseline = {
        alts: [],
        aspect: null,
        caption: "Caption 1",
        kind: "still",
        media: "m/p1.png",
        numbers: "",
        quote: null,
        source: "",
        thumb: null,
        title: "Piece 1",
      };
      // Valid keep-all plan: allowed, but same bytes while still queued do not land the revision.
      const synced = await run(
        upsert([piece(1, { changePlan: planAsJson(keepAllPlan(baseline)) }), piece(2)]),
      );
      expect(synced.landed).toBe(0);
      const open = await card("p1");
      expect(open?.regen?.status).toBe("queued");
    });

    it("and the request row in Activity opens that card", async () => {
      const requestId = await sendBack();
      await run(report({ id: requestId, status: "done" }));
      const requests = await run(activity);
      const row = requests.find((request) => request.id === requestId);
      expect(row).toMatchObject({ itemId: "p1", kind: "edit", status: "done" });
      const opened = await run(detail({ requestId }));
      expect(opened.item).toMatchObject({ caption: "Caption 1", id: "p1", where: "queue" });
    });
  });

  describe("detail for every kind of Activity row", () => {
    it("opens a scheduled post's card and a batch request without an item", async () => {
      await run(
        upsert([
          piece(2, {
            alts: ["Alt A", "Alt B"],
            caption: "Draft caption",
            media: "m/p2.png",
            version: 2,
          }),
        ]),
      );
      const posted = await run(
        decide({ action: "post", caption: "hello", id: "p2", when: "auto" }),
      );
      const batch = await run(newBatch({ count: 5, images: null, text: "ideas about Effect" }));
      const scheduled = await run(detail({ requestId: must(posted.requestId, "post") }));
      const batchDetail = await run(detail({ requestId: batch.requestId }));
      expect(scheduled.item).toMatchObject({
        alts: ["Alt A", "Alt B"],
        caption: "Draft caption",
        decision: { caption: "hello" },
        id: "p2",
        where: "scheduled",
      });
      expect(scheduled.item?.media).toMatch(/\/api\/media\/m\/p2\.png$/u);
      expect(batchDetail).toMatchObject({
        item: null,
        request: { kind: "batch", payload: { count: 5, text: "ideas about Effect" } },
      });
    });
  });

  describe("Convex auth boundaries", () => {
    it("refuses a wrong server secret", async () => {
      await expect(t.query(api.feed.cards, { secret: "x".repeat(40) })).rejects.toThrow(
        /server secret required/u,
      );
    });

    it("refuses an expired or tampered view token", async () => {
      const past = Date.now() - 1000;
      const signature = createHmac("sha256", SERVER_SECRET)
        .update(`swipe-feed view:${past}`)
        .digest("base64url");
      await expect(t.query(api.live.feed, { token: `${past}.${signature}` })).rejects.toThrow(
        /expired/u,
      );
      const { token } = await run(liveTokens);
      await expect(t.query(api.live.feed, { token: `${token}x` })).rejects.toThrow(
        /bad view token/u,
      );
    });

    it("every public function in convex/_generated/api.d.ts takes the server secret or a token", async () => {
      const functions = await publicFunctions();
      expect(functions.length).toBeGreaterThan(40);
      const unguarded = functions.filter(
        ({ args }) => !(args.includes("secret") || args.includes("token")),
      );
      expect(unguarded).toStrictEqual([]);
    });
  });
});
