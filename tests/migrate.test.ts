import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { SERVER_SECRET, testApp } from "./support/app";

const at = Date.parse("2026-12-20T10:00:00Z");
const item = (id: string, num: number) => ({
  alts: [],
  aspect: 1,
  batch: "b1",
  caption: `Caption ${num}`,
  created: at + num,
  deferredAt: null,
  edited: false,
  id,
  kind: "text",
  media: null,
  num,
  numbers: "",
  quote: null,
  restoredAt: null,
  source: "",
  threadId: null,
  thumb: null,
  title: `Piece ${num}`,
  updatedAt: at,
  version: 1,
});

const skipped = {
  caption: null,
  itemId: "p2",
  note: "imported",
  requestId: null,
  status: "pass",
  updatedAt: at,
  version: 1,
};

/** A row the migration script sends: an items row or a decisions row. */
type ImportRow = ReturnType<typeof item> | typeof skipped;

describe("Neon import", () => {
  it("upserts rows by their own ids and recomputes which items are decided", async () => {
    const { t } = testApp();
    const importRows = (table: "decisions" | "items", rows: ImportRow[]) =>
      t.mutation(api.migrate.importRows, { rows, secret: SERVER_SECRET, table });
    await importRows("items", [item("p1", 1), item("p2", 2)]);
    await importRows("items", [item("p1", 1)]);
    await importRows("decisions", [skipped]);
    await expect(t.mutation(api.migrate.recountDecided, { secret: SERVER_SECRET })).resolves.toBe(
      1,
    );
    const items = await t.run((ctx) => ctx.db.query("items").collect());
    expect(items.map((row) => row.id).toSorted()).toStrictEqual(["p1", "p2"]);
    const cards = await t.query(api.feed.cards, { secret: SERVER_SECRET });
    expect(cards.map((card) => card.id)).toStrictEqual(["p1"]);
  });
});
