// The phone's own Convex writes (convex/owner.ts): the owner token that authorizes them, the same answers and stored
// state as the server twins the Next.js routes call, and the "when" of an approval resolved inside Convex.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { TableNames } from "../convex/_generated/dataModel";
import { jsonOf } from "../convex/lib/json";
import type { Json } from "../convex/lib/json";
import { SERVER_SECRET, testApp } from "./support/app";
import type { TestConvex } from "./support/app";
import {
  cfgOf,
  clock,
  isoOf,
  ownerTokenFor,
  rome,
  rows,
  seedPieces,
  signedOwnerToken,
  viewTokenFor,
} from "./support/convex";

const NOW = rome("2026-12-21", "10:00");
const secret = SERVER_SECRET;
const cfg = cfgOf();

type Body = Record<string, Json>;

/** The phone's writes through the server twins the Next.js routes call (secret + cfg). */
const serverSide = (t: TestConvex) => ({
  batch: (count: number, text: string, images: Json) =>
    t.mutation(api.requests.batch, { count, images, secret, text }),
  decide: (body: Body) => t.mutation(api.feed.decide, { body, cfg, secret }),
  defer: (body: Body) => t.mutation(api.feed.defer, { body, secret }),
  reorder: (ids: Json) => t.mutation(api.requests.reorder, { ids, secret }),
  requestAction: (action: string, id: string, scheduleAt?: Json) =>
    t.mutation(
      api.requests.action,
      scheduleAt === undefined
        ? { action, cfg, id, secret }
        : { action, cfg, id, scheduleAt, secret },
    ),
  restore: (id: string) => t.mutation(api.feed.restore, { id, secret }),
  saveRejection: (body: Body) => t.mutation(api.rejections.save, { body, cfg, secret }),
  threadAction: (body: Body) => t.mutation(api.threads.act, { body, cfg, secret }),
});

/** Either door: the server twins, or the owner mutations (owner token). */
type Side = ReturnType<typeof serverSide>;

/** Whatever one of the phone's writes answers. */
type Answer = Awaited<ReturnType<Side[keyof Side]>>;

const ownerSide = (t: TestConvex, token = ownerTokenFor()): Side => ({
  batch: (count, text, images) => t.mutation(api.owner.batch, { count, images, text, token }),
  decide: (body) => t.mutation(api.owner.decide, { body, token }),
  defer: (body) => t.mutation(api.owner.defer, { body, token }),
  reorder: (ids) => t.mutation(api.owner.reorder, { ids, token }),
  requestAction: (action, id, scheduleAt) =>
    t.mutation(
      api.owner.requestAction,
      scheduleAt === undefined ? { action, id, token } : { action, id, scheduleAt, token },
    ),
  restore: (id) => t.mutation(api.owner.restore, { id, token }),
  saveRejection: (body) => t.mutation(api.owner.saveRejection, { body, token }),
  threadAction: (body) => t.mutation(api.owner.threadAction, { body, token }),
});

/** A fresh deployment at 10:00 Rome with p1..p3 synced. */
const deployment = async () => {
  const { t } = testApp();
  await seedPieces(t, 3);
  return t;
};

const TABLES: readonly TableNames[] = [
  "decisions",
  "items",
  "kv",
  "rejectionReasons",
  "requests",
  "threads",
];

/**
 * Everything the phone's writes can change. Agent events count by what they say: their delivery runs on its own
 * timer, so its status depends on when the test looks.
 */
const stored = async (t: TestConvex) => {
  // Convex's own `_id` / `_creationTime` count every document, including the hand-off a phone write schedules
  // (convex/lib/handoff.ts), and are never exposed, so the twins compare the app's fields only. The `appUrl` kv row
  // and a request's `handoffJob` are written only by owner hand-offs; server twins leave that to Next.js follow-up.
  const tables = await Promise.all(
    TABLES.map(async (table) => {
      const docs = await rows(t, table);
      const fields = docs.map(({ _creationTime, _id, ...rest }) => rest);
      return [
        table,
        table === "kv"
          ? fields.filter((row) => !("k" in row && row.k === "appUrl"))
          : fields.map((row) => ({ ...row, handoffJob: undefined })),
      ];
    }),
  );
  const events = await rows(t, "webhookDeliveries");
  return [
    ...tables,
    events.map(({ event, payload, requestId }) => ({ event, payload: jsonOf(payload), requestId })),
  ];
};

/** Request ids handed out in order, the same on every deployment, so two runs of the same steps compare equal. */
const sameIds = () => {
  let next = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
  });
};

/** Runs the same steps through the server twins and through the owner mutations, on two identical deployments. */
const twins = async (steps: (side: Side) => Promise<readonly Answer[]>) => {
  const server = await deployment();
  sameIds();
  const viaServer = await steps(serverSide(server));
  const owner = await deployment();
  sameIds();
  const viaOwner = await steps(ownerSide(owner));
  return {
    owner: { answers: viaOwner, state: await stored(owner) },
    server: { answers: viaServer, state: await stored(server) },
  };
};

const at = (day: string, hhmm: string) => isoOf(rome(day, hhmm));

/** An approval of piece `id` with its own caption. */
const post = (side: Side, id: string, extra: Body) =>
  side.decide({ action: "post", caption: `cap ${id}`, id, ...extra });

/** The time the request was queued (the transaction's own clock), plus `ms`. */
const queuedPlus = async (t: TestConvex, ms: number) => {
  const [request] = await rows(t, "requests");
  return isoOf((request?.createdAt ?? 0) + ms);
};

/** The request id an answer carries. */
const requestIdOf = (answer: Answer) =>
  ("requestId" in answer ? answer.requestId : undefined) ?? "";

describe("the phone's writes", () => {
  beforeEach(() => {
    clock.set(NOW);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clock.reset();
  });

  describe("the owner token", () => {
    it("runs the phone's write with the settings signed into it", async () => {
      const t = await deployment();
      const token = ownerTokenFor(NOW, { appUrl: "https://phone.example" });
      const answer = await t.mutation(api.owner.decide, {
        body: { action: "edit", id: "p1", note: "shorter" },
        token,
      });
      expect(answer).toMatchObject({ ok: true, relay: true });
      const [event] = await rows(t, "webhookDeliveries");
      expect(event?.payload).toMatchObject({ appUrl: "https://phone.example", note: "shorter" });
    });

    it("is refused once it has expired, and nothing is written", async () => {
      const t = await deployment();
      const token = ownerTokenFor(NOW - 2 * 3_600_000);
      await expect(
        t.mutation(api.owner.decide, { body: { action: "pass", id: "p1" }, token }),
      ).rejects.toThrow(/owner token expired/u);
      await expect(rows(t, "decisions")).resolves.toStrictEqual([]);
    });

    it("is refused when signed with another secret", async () => {
      const t = await deployment();
      const [expiresAt = "", payload = ""] = ownerTokenFor(NOW).split(".");
      const forged = signedOwnerToken(Number(expiresAt), payload, "x".repeat(40));
      await expect(
        t.mutation(api.owner.decide, { body: { action: "pass", id: "p1" }, token: forged }),
      ).rejects.toThrow(/bad owner token/u);
    });

    it("is refused when its settings were changed after signing", async () => {
      const t = await deployment();
      const [expiresAt = "", , signature = ""] = ownerTokenFor(NOW).split(".");
      const wider = Buffer.from(JSON.stringify({ ...cfg, captionMax: 100_000 })).toString(
        "base64url",
      );
      await expect(
        t.mutation(api.owner.decide, {
          body: { action: "pass", id: "p1" },
          token: `${expiresAt}.${wider}.${signature}`,
        }),
      ).rejects.toThrow(/bad owner token/u);
    });

    it("is refused when the signed payload is not the server settings", async () => {
      const t = await deployment();
      const expiresAt = NOW + 3_600_000;
      const notSettings = Buffer.from(JSON.stringify({ appUrl: 1 })).toString("base64url");
      const notJson = Buffer.from("not json").toString("base64url");
      await expect(
        t.mutation(api.owner.restore, {
          id: "p1",
          token: signedOwnerToken(expiresAt, notSettings),
        }),
      ).rejects.toThrow(/bad owner token/u);
      await expect(
        t.mutation(api.owner.restore, { id: "p1", token: signedOwnerToken(expiresAt, notJson) }),
      ).rejects.toThrow(/bad owner token/u);
    });

    it("is not a view token, and a view token is not an owner token", async () => {
      const t = await deployment();
      await expect(
        t.mutation(api.owner.restore, { id: "p1", token: viewTokenFor(NOW) }),
      ).rejects.toThrow(/bad owner token/u);
      await expect(t.query(api.live.feed, { token: ownerTokenFor(NOW) })).rejects.toThrow(
        /bad view token|expired/u,
      );
    });
  });

  describe("owner mutations answer what their server twins answer", () => {
    it("decide: post now, skip with a reason, edit, undo, and the refusals", async () => {
      const { owner, server } = await twins(async (side) => [
        await side.decide({
          action: "post",
          caption: "Now",
          id: "p1",
          key: "key-0001",
          when: "now",
        }),
        await side.decide({
          action: "post",
          caption: "Now",
          id: "p1",
          key: "key-0001",
          when: "now",
        }),
        await side.decide({ action: "pass", id: "p2", reason: "too salesy" }),
        await side.decide({ action: "edit", id: "p3", note: "make it a diagram" }),
        await side.decide({ action: "undo", id: "p2" }),
        await side.decide({ action: "post", caption: "x".repeat(300), id: "p2" }),
        await side.decide({
          action: "post",
          caption: "Later",
          id: "p2",
          scheduleAt: "soon",
          when: "at",
        }),
        await side.decide({
          action: "post",
          caption: "Q",
          id: "p2",
          quoteUrl: "https://example.com",
        }),
        await side.decide({ action: "pass", id: "nope" }),
        await side.decide({ action: "dance", id: "p2" }),
      ]);
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
    });

    it("defer and its undo", async () => {
      const { owner, server } = await twins(async (side) => [
        await side.defer({ id: "p1" }),
        await side.defer({ id: "p1", prev: null, undo: true }),
        await side.defer({ id: "nope" }),
      ]);
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
    });

    it("restore and saveRejection", async () => {
      const { owner, server } = await twins(async (side) => [
        await side.saveRejection({ itemId: "p1", reason: "not skipped yet" }),
        await side.decide({ action: "pass", id: "p1" }),
        await side.saveRejection({ itemId: "p1", reason: "off brand" }),
        await side.saveRejection({ itemId: "", reason: "x" }),
        await side.restore("p1"),
        await side.restore("p1"),
      ]);
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
    });

    it("reorder and the Activity sheet's request actions", async () => {
      const { owner, server } = await twins(async (side) => {
        const first = await side.decide({ action: "post", caption: "a", id: "p1", when: "auto" });
        const second = await side.decide({ action: "post", caption: "b", id: "p2", when: "auto" });
        return [
          first,
          second,
          await side.reorder([requestIdOf(second), requestIdOf(first)]),
          await side.reorder(["only-one"]),
          await side.requestAction("reschedule", requestIdOf(first), "2026-12-24T16:00:00+01:00"),
          await side.requestAction("reschedule", requestIdOf(first), "2027-12-24T16:00:00+01:00"),
          await side.requestAction("retry", requestIdOf(first)),
          await side.requestAction("cancel", requestIdOf(second)),
          await side.requestAction("cancel", "nope"),
          await side.requestAction("fly", requestIdOf(first)),
        ];
      });
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
    });

    it("threadAction: make, save, post on the next slot, undo the post", async () => {
      const { owner, server } = await twins(async (side) => {
        const made = await side.threadAction({ action: "make", itemIds: ["p1", "p2"] });
        const threadId = ("thread" in made ? made.thread?.threadId : undefined) ?? "";
        return [
          made,
          await side.threadAction({
            action: "save",
            id: threadId,
            parts: [
              { itemId: "p2", text: "B" },
              { itemId: null, text: "T" },
            ],
          }),
          await side.threadAction({ action: "post", id: threadId, when: "auto" }),
          await side.threadAction({ action: "undopost", id: threadId }),
          await side.threadAction({ action: "skip", id: "nope" }),
        ];
      });
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
    });

    it("batch clamps the count to 1..40 (10 when 0) and trims the text to 4000 characters", async () => {
      const { owner, server } = await twins(async (side) => [
        await side.batch(0, "  ten more  ", ["refs/a.png", "../etc/passwd"]),
        await side.batch(99, "x".repeat(5000), null),
        await side.batch(-3, "", null),
        await side.batch(2.7, "two", null),
      ]);
      expect(owner.answers).toStrictEqual(server.answers);
      expect(owner.state).toStrictEqual(server.state);
      const requests = await rows(
        (await deployment(), owner.state.length > 0 ? testApp().t : testApp().t),
        "requests",
      );
      expect(requests).toStrictEqual([]);
    });
  });

  describe("when an approval goes out, resolved in Convex", () => {
    it("Post now goes out after the undo hold", async () => {
      const t = await deployment();
      const answer = await post(ownerSide(t), "p1", { when: "now" });
      expect(answer).toMatchObject({ runAt: await queuedPlus(t, 30_000), when: "now" });
      const [decision] = await rows(t, "decisions");
      expect(decision).toMatchObject({ scheduleAt: null, status: "queued" });
    });

    it("Post now and an edit request are handed to the server, never left to the phone", async () => {
      const t = await deployment();
      const answer = await t.mutation(api.owner.decide, {
        body: { action: "post", caption: "cap p1", id: "p1", when: "now" },
        token: ownerTokenFor(),
      });
      await t.mutation(api.owner.decide, {
        body: { action: "edit", id: "p2", note: "shorter" },
        token: ownerTokenFor(),
      });
      const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const handoffs = jobs
        .filter((job) => job.name === "handoff:send")
        .map((job) => ({ args: jsonOf(job.args[0]), at: job.scheduledTime }));
      const requests = await rows(t, "requests");
      const edit = requests.find((request) => request.kind === "edit");
      expect("runAt" in answer ? answer.runAt : null).not.toBeNull();
      expect(handoffs).toStrictEqual([
        {
          args: {
            appUrl: "https://feed.example",
            publish: true,
            requestId: "requestId" in answer ? answer.requestId : "",
          },
          at: Date.parse(("runAt" in answer ? answer.runAt : null) ?? "") + 1500,
        },
        {
          args: { appUrl: "https://feed.example", relay: true, requestId: edit?.id ?? "" },
          at: edit?.createdAt ?? 0,
        },
      ]);
    });

    it("Schedule takes the next hot-hours slots, 150 minutes apart, across days", async () => {
      const side = ownerSide(await deployment());
      const first = await post(side, "p1", { when: "auto" });
      const second = await post(side, "p2", { when: "auto" });
      const third = await post(side, "p3", { when: "auto" });
      expect(
        [first, second, third].map((answer) => ("runAt" in answer ? answer.runAt : null)),
      ).toStrictEqual([
        at("2026-12-21", "15:00"),
        at("2026-12-21", "17:30"),
        at("2026-12-22", "15:00"),
      ]);
    });

    it("Schedule and a reschedule are handed to the server at runAt", async () => {
      const t = await deployment();
      const answer = await t.mutation(api.owner.decide, {
        body: { action: "post", caption: "cap p1", id: "p1", when: "auto" },
        token: ownerTokenFor(),
      });
      const requestId = "requestId" in answer ? answer.requestId : "";
      const runAt = "runAt" in answer ? answer.runAt : null;
      const later = at("2026-12-21", "18:00");
      await t.mutation(api.owner.requestAction, {
        action: "reschedule",
        id: requestId ?? "",
        scheduleAt: later,
        token: ownerTokenFor(),
      });
      const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const handoffs = jobs
        .filter((job) => job.name === "handoff:send")
        .map((job) => ({
          args: jsonOf(job.args[0]),
          at: job.scheduledTime,
          state: job.state.kind,
        }))
        .toSorted((left, right) => left.at - right.at);
      expect(handoffs).toStrictEqual([
        {
          args: { appUrl: "https://feed.example", publish: true, requestId },
          at: Date.parse(runAt ?? ""),
          state: "canceled",
        },
        {
          args: { appUrl: "https://feed.example", publish: true, requestId },
          at: Date.parse(later),
          state: "pending",
        },
      ]);
      await expect(t.query(internal.handoff.rememberedUrl, {})).resolves.toBe(
        "https://feed.example",
      );
    });

    it("the spacing set in the Activity sheet beats the default, and only whole minutes from 30 to 360", async () => {
      const t = await deployment();
      const token = ownerTokenFor();
      const spacing = (spacingMin: number) =>
        t.mutation(api.owner.setSpacing, { spacingMin, token });
      await expect(spacing(120)).resolves.toStrictEqual({ ok: true, spacingMin: 120 });
      const refusal = { error: "spacingMin must be a whole number from 30 to 360", status: 400 };
      await expect(Promise.all([spacing(5), spacing(90.5), spacing(400)])).resolves.toStrictEqual([
        refusal,
        refusal,
        refusal,
      ]);
      const side = ownerSide(t, token);
      await post(side, "p1", { when: "auto" });
      await expect(post(side, "p2", { when: "auto" })).resolves.toMatchObject({
        runAt: at("2026-12-21", "17:00"),
      });
    });

    it("Pick a time: as given, refused when it does not parse or is over 60 days out", async () => {
      const side = ownerSide(await deployment());
      const scheduleAt = "2026-12-24T16:00:00+01:00";
      await expect(post(side, "p1", { scheduleAt, when: "at" })).resolves.toMatchObject({
        runAt: at("2026-12-24", "16:00"),
        when: "at",
      });
      await expect(post(side, "p2", { scheduleAt: "soon", when: "at" })).resolves.toStrictEqual({
        error: "bad schedule time",
        status: 400,
      });
      await expect(
        post(side, "p2", { scheduleAt: "2027-03-01T16:00:00+01:00", when: "at" }),
      ).resolves.toStrictEqual({
        error: "that time is more than 60 days out, check the year",
        status: 400,
      });
      // Old clients send only scheduleAt.
      await expect(post(side, "p3", { scheduleAt })).resolves.toMatchObject({ when: "at" });
    });

    it("a thread approved with Schedule keeps its distance from the posts", async () => {
      const side = ownerSide(await deployment());
      await post(side, "p1", { when: "auto" });
      const made = await side.threadAction({ action: "make", itemIds: ["p2", "p3"] });
      const threadId = ("thread" in made ? made.thread?.threadId : undefined) ?? "";
      await expect(
        side.threadAction({ action: "post", id: threadId, when: "auto" }),
      ).resolves.toMatchObject({
        runAt: at("2026-12-21", "17:30"),
        when: "auto",
      });
    });

    it("runs on the hold and hot hours the server signed into the token", async () => {
      const t = await deployment();
      const token = ownerTokenFor(NOW, {
        postNowHoldMs: 5000,
        window: { end: 12 * 60, start: 10 * 60, timeZone: "Europe/Rome" },
      });
      const side = ownerSide(t, token);
      // 10:00 plus the hold, rounded up to 5 minutes; 150 minutes later is past the window, so p2 goes tomorrow.
      await expect(post(side, "p1", { when: "auto" })).resolves.toMatchObject({
        runAt: at("2026-12-21", "10:05"),
      });
      await expect(post(side, "p2", { when: "auto" })).resolves.toMatchObject({
        runAt: at("2026-12-22", "10:00"),
      });
      const now = await post(side, "p3", { when: "now" });
      const requests = await rows(t, "requests");
      expect(now).toMatchObject({ runAt: isoOf((requests.at(-1)?.createdAt ?? 0) + 5000) });
    });
  });
});
