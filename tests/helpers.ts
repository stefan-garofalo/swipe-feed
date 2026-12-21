import { convexTest } from "convex-test";
import type { TestConvex as ConvexTest } from "convex-test";
import { vi } from "vitest";
import type { TableNames } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { backendFrom, setBackend } from "@/lib/backend";
import type { Backend } from "@/lib/backend";

export const modules = import.meta.glob("../convex/**/*.ts");
export const SERVER_SECRET = "test-convex-server-secret-0123456789abcdef";

export type TestConvex = ConvexTest<typeof schema>;

/** The in-memory deployment and the app backend wired to it. */
export interface TestBackend {
  backend: Backend;
  t: TestConvex;
}

/** A fresh in-memory Convex deployment with the real schema and functions, wired in as the app's backend. */
export const testBackend = (): TestBackend => {
  process.env.CONVEX_SERVER_SECRET = SERVER_SECRET;
  const t = convexTest(schema, modules);
  const backend = backendFrom({
    mutation: (ref, args) => t.mutation(ref, args),
    query: (ref, args) => t.query(ref, args),
  });
  setBackend(backend);
  return { backend, t };
};

/** The value, or a thrown error naming what was missing (narrows away null and undefined). */
export const must = <T>(value: T | null | undefined, message: string): T => {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
};

/** Moves Date (seen by the app and by Convex functions alike); timers stay real. */
export const clock = {
  advance: (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
  },
  reset: () => {
    vi.useRealTimers();
  },
  set: (at: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
  },
};

export const body = async (response: Response) => ({
  status: response.status,
  ...(await response.json()),
});

/** 2026-12-21 is a Monday; Rome is UTC+1 in winter. */
export const rome = (day: string, hhmm: string, offset = "+01:00") =>
  new Date(`${day}T${hhmm}:00${offset}`).getTime();

export const addMedia = async (t: TestConvex, ...keys: string[]) => {
  await t.run(async (ctx) => {
    await Promise.all(
      keys.map((key) =>
        ctx.db.insert("media", {
          contentType: key.endsWith(".mp4") ? "video/mp4" : "image/png",
          createdAt: Date.now(),
          key,
          size: 3,
          url: `https://blob.example/${key}`,
        }),
      ),
    );
  });
};

/** Every row of a table, for assertions on stored state. */
export const rows = <T extends TableNames>(t: TestConvex, table: T) =>
  t.run((ctx) => ctx.db.query(table).collect());

export const requestRow = (t: TestConvex, id: string) =>
  t.run((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );
