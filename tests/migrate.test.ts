import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { feed } from "@/lib/feed/items";
import type { JsonRecord } from "@/lib/json";
import { rows, SERVER_SECRET, testBackend } from "./helpers";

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

describe("Neon import", () => {
  it("upserts rows by their own ids and recomputes which items are decided", async () => {
    const { backend, t } = testBackend();
    const importRows = (table: "decisions" | "items", list: JsonRecord[]) =>
      t.mutation(api.migrate.importRows, { rows: list, secret: SERVER_SECRET, table });
    await importRows("items", [item("p1", 1), item("p2", 2)]);
    await importRows("items", [item("p1", 1)]);
    await importRows("decisions", [
      {
        caption: null,
        itemId: "p2",
        note: "imported",
        requestId: null,
        status: "pass",
        updatedAt: at,
        version: 1,
      },
    ]);
    await expect(t.mutation(api.migrate.recountDecided, { secret: SERVER_SECRET })).resolves.toBe(
      1,
    );
    const items = await rows(t, "items");
    expect(items.map((row) => row.id).toSorted()).toStrictEqual(["p1", "p2"]);
    const cards = await feed(backend);
    expect(cards.map((card) => card.id)).toStrictEqual(["p1"]);
  });
});
