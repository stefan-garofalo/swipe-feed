// @ts-check
// File system steps the CLIs take, as Effects. A failure carries Node's own message (it names the path).
import fs from "node:fs";
import path from "node:path";
import * as Effect from "effect/Effect";
import { CliFailure, messageOf } from "./failure.mjs";

/**
 * @param {unknown} cause what the fs call threw
 * @returns {CliFailure} the failure with Node's message
 */
const failed = (cause) => new CliFailure({ message: messageOf(cause) });

/**
 * @param {string} file a path
 * @returns {Effect.Effect<boolean>} whether something exists there
 */
export const exists = (file) => Effect.sync(() => fs.existsSync(file));

/**
 * @param {string} file a path
 * @returns {Effect.Effect<string, CliFailure>} the file's UTF-8 text
 */
export const readText = (file) =>
  Effect.try({ catch: failed, try: () => fs.readFileSync(file, "utf-8") });

/**
 * @param {string} file a path
 * @returns {Effect.Effect<Buffer, CliFailure>} the file's bytes
 */
export const readBytes = (file) => Effect.try({ catch: failed, try: () => fs.readFileSync(file) });

/**
 * @param {string} file a path
 * @param {string | Uint8Array} data what to write
 * @returns {Effect.Effect<void, CliFailure>} done when written
 */
export const writeFile = (file, data) =>
  Effect.try({
    catch: failed,
    try: () => {
      fs.writeFileSync(file, data);
    },
  });

/**
 * @param {string} dir a path
 * @returns {Effect.Effect<void, CliFailure>} done when the folder and its parents exist
 */
export const makeDir = (dir) =>
  Effect.try({
    catch: failed,
    try: () => {
      fs.mkdirSync(dir, { recursive: true });
    },
  });

/**
 * @param {string} dir a folder
 * @returns {Effect.Effect<ReadonlyArray<string>, CliFailure>} the names in it
 */
export const listDir = (dir) => Effect.try({ catch: failed, try: () => fs.readdirSync(dir) });

/**
 * @param {string} file a path
 * @returns {Effect.Effect<fs.Stats, CliFailure>} its size and times
 */
export const stat = (file) => Effect.try({ catch: failed, try: () => fs.statSync(file) });

/**
 * @param {string} file a path
 * @returns {Effect.Effect<void>} done; a missing file is fine
 */
export const removeFile = (file) =>
  Effect.sync(() => {
    fs.rmSync(file, { force: true });
  });

/**
 * Writes bytes to a file, making its folder first.
 * @param {string} file a path
 * @param {Uint8Array} data what to write
 * @returns {Effect.Effect<void, CliFailure>} done when written
 */
export const writeFileIn = (file, data) =>
  Effect.andThen(makeDir(path.dirname(file)), writeFile(file, data));

/**
 * `JSON.parse`, keeping its message (with the position) on failure.
 * @param {string} text JSON text
 * @returns {Effect.Effect<unknown, CliFailure>} the parsed value, still to decode
 */
export const parseJson = (text) =>
  Effect.try({
    catch: failed,
    try: () => {
      /** @type {unknown} */
      const value = JSON.parse(text);
      return value;
    },
  });
