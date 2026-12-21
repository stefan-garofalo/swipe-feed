// @ts-check
// Local drafts: `pieces/NNN-slug/` folders with a meta.json, found by folder name, number or path.
import path from "node:path";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { CliFailure } from "./failure.mjs";
import { exists, listDir, makeDir, writeFile } from "./files.mjs";

/**
 * The leading base-10 integer of a text, read exactly as `Number.parseInt(text, 10)` reads it.
 * @param {string} text a folder name or an argument
 * @returns {number} the number, NaN when there is none
 */
export const leadingInt = (text) => {
  const digits = /^\s*(?<digits>[+-]?\d+)/u.exec(text)?.groups?.digits;
  return digits === undefined ? Number.NaN : Number(digits);
};

/**
 * @param {string} pieces the drafts folder
 * @returns {Effect.Effect<ReadonlyArray<string>, CliFailure>} the names of its folders with a meta.json, sorted
 */
export const pieceDirs = (pieces) =>
  Effect.gen(function* () {
    if (!(yield* exists(pieces))) {
      return [];
    }
    const names = yield* listDir(pieces);
    const found = yield* Effect.filter(names, (name) =>
      exists(path.join(pieces, name, "meta.json")),
    );
    return found.toSorted();
  });

/**
 * A piece by path (a folder with a meta.json), folder name, or number (`7`, `007`, `007-slug`).
 * @param {string} pieces the drafts folder
 * @param {string} arg what the user typed
 * @returns {Effect.Effect<string | null, CliFailure>} the piece's folder, null when nothing matches
 */
export const findPiece = (pieces, arg) =>
  Effect.gen(function* () {
    if (arg === "") {
      return null;
    }
    if (yield* exists(path.join(arg, "meta.json"))) {
      return path.resolve(arg);
    }
    const name = (yield* pieceDirs(pieces)).find(
      (dir) => dir === arg || leadingInt(dir) === leadingInt(arg),
    );
    return name === undefined ? null : path.join(pieces, name);
  });

/**
 * The folders to publish: every piece for `--all`, else each argument's piece (the first unknown one stops the run).
 * @param {string} pieces the drafts folder
 * @param {ReadonlyArray<string>} args the command's arguments
 * @returns {Effect.Effect<ReadonlyArray<string>, CliFailure>} the folders, in argument order
 */
export const publishTargets = (pieces, args) =>
  args.includes("--all")
    ? Effect.map(pieceDirs(pieces), (names) => names.map((name) => path.join(pieces, name)))
    : Effect.forEach(args, (arg) =>
        findPiece(pieces, arg).pipe(
          Effect.filterOrFail(
            Predicate.isNotNull,
            () => new CliFailure({ message: `no piece "${arg}"` }),
          ),
        ),
      );

/**
 * Makes `pieces/NNN-slug/` (the next number) with an `output/` folder and a blank meta.json.
 * @param {string} pieces the drafts folder
 * @param {string} slug the name after the number
 * @param {string | null | undefined} batch the batch for meta.json (undefined leaves the key out)
 * @returns {Effect.Effect<string, CliFailure>} the new folder's name
 */
export const newPiece = (pieces, slug, batch) =>
  Effect.gen(function* () {
    const numbers = (yield* pieceDirs(pieces)).map((name) => {
      const value = leadingInt(name);
      return Number.isNaN(value) ? 0 : value;
    });
    const num = Math.max(0, ...numbers) + 1;
    const name = `${String(num).padStart(3, "0")}-${slug}`;
    const dir = path.join(pieces, name);
    yield* makeDir(path.join(dir, "output"));
    const created = new Date(yield* Clock.currentTimeMillis).toISOString();
    const meta = {
      alts: [],
      aspect: 1,
      batch,
      caption: "",
      created,
      kind: "still",
      media: "output/card.png",
      num,
      numbers: "",
      source: "",
      title: "",
    };
    yield* writeFile(path.join(dir, "meta.json"), JSON.stringify(meta, null, 1));
    return name;
  });
