// The Effect-to-Convex adapter runs handlers on the synchronous scheduler: a Convex query or mutation has no event loop
// to come back to, so a fiber must never park itself behind a timer, however long the handler runs.
import { convexTest } from "convex-test";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runMutation, runQuery } from "../convex/lib/effect/run";
import { read, write } from "../convex/lib/effect/services";
import schema from "../convex/schema";
import { modules } from "./support/app";

describe("Convex Effect adapter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs a long concurrent handler without scheduling a timer", async () => {
    const t = convexTest(schema, modules);
    const items = Array.from({ length: 20_000 }, (_, index) => index);
    const timeout = vi.spyOn(globalThis, "setTimeout");
    const immediate = vi.spyOn(globalThis, "setImmediate");
    const count = await t.run((ctx) =>
      runQuery(
        ctx,
        Effect.map(
          Effect.forEach(items, Effect.succeed, { concurrency: 4 }),
          (done) => done.length,
        ),
      ),
    );
    expect(count).toBe(20_000);
    expect(timeout).not.toHaveBeenCalled();
    expect(immediate).not.toHaveBeenCalled();
  });

  it("gives reads and writes the same transaction", async () => {
    const t = convexTest(schema, modules);
    const stored = await t.run((ctx) =>
      runMutation(
        ctx,
        Effect.andThen(
          write((db) => db.db.insert("kv", { k: "probe", v: 1 })),
          read((db) =>
            db.db
              .query("kv")
              .withIndex("byK", (q) => q.eq("k", "probe"))
              .unique(),
          ),
        ),
      ),
    );
    expect(stored?.v).toBe(1);
  });
});
