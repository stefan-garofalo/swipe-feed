// Convex deploy rejects a module path whose component has a hyphen (or any character outside
// alphanumeric, underscore, period). Typecheck, Vitest and Next build do not load that check.
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COMPONENT = /^[\w.]+$/u;

/** Every file and directory under `convex/`, excluding generated modules. */
const convexPaths = (dir: string, relative = ""): string[] => {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const nextRel = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "_generated") {
        continue;
      }
      found.push(nextRel, ...convexPaths(path.join(dir, entry.name), nextRel));
      continue;
    }
    if (entry.name.endsWith(".ts") || entry.name.endsWith(".js")) {
      found.push(nextRel);
    }
  }
  return found;
};

describe("Convex module paths", () => {
  it("use only alphanumeric characters, underscores, or periods in each path component", () => {
    const root = path.join(import.meta.dirname, "..", "convex");
    const invalid = convexPaths(root).filter((rel) =>
      rel.split("/").some((part) => !COMPONENT.test(part)),
    );
    expect(invalid).toStrictEqual([]);
  });
});
