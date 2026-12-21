#!/usr/bin/env node
/// <reference types="node" />

import { execFile as execFileCallback, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import process from "node:process";
import path from "node:path";
import { promisify } from "node:util";

import { isManagedQualityPathExcluded } from "./managed-lint.mjs";
import { batchBySize, loadManagedLint } from "./managed-lint-runner.mjs";

// oxlint-disable-next-line typescript/strict-void-return -- promisify takes Node's callback-style execFile.
const execFile = promisify(execFileCallback);
/** @param {unknown} value - Untrusted decoded input. @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/** @param {unknown} error - Any thrown value. @returns {string} Its message. */
const errorMessage = (error) => (error instanceof Error ? error.message : String(error));
/** @param {unknown} value - Decoded generated contract. @returns {value is import("./commit-gate-runner.d.ts").CommitGateRunnerContract} */
const isContract = (value) =>
  isRecord(value) &&
  ["lint", "formatCheck"].every(
    (key) => value[key] === undefined || typeof value[key] === "string",
  ) &&
  (typeof value.lint === "string" || typeof value.formatCheck === "string") &&
  ["owner", "path", "root"].every(
    (key) => value[key] === undefined || typeof value[key] === "string",
  ) &&
  (value.execution === undefined ||
    (isRecord(value.execution) &&
      ["lint", "formatCheck"].every(
        (key) => value.execution[key] === undefined || typeof value.execution[key] === "string",
      )));
/** Byte budget for one `sh -c` command string; Linux rejects a single argument over 128 KiB (#232). */
const commandBudget = 96 * 1024;
/** Staged listings of large repositories exceed Node's 1 MiB default output buffer (#232). */
const stagedListingBuffer = 256 * 1024 * 1024;
/** Check processes still running, stopped when a signal interrupts the gate. @type {Set<import("node:child_process").ChildProcess>} */
const runningChecks = new Set();

/**
 * Run one check with output streamed to files, so output size never truncates or fails the check.
 * @param {{ command: string, cwd: string, environment: NodeJS.ProcessEnv, output: string }} options - Shell command, owner directory, extra environment, and output file prefix.
 */
const run = async ({ command, cwd, environment, output }) => {
  const stdoutHandle = await open(`${output}.stdout`, "w");
  const stderrHandle = await open(`${output}.stderr`, "w");
  let code = 1;
  let launchError = "";
  try {
    const child = spawn("sh", ["-c", command], {
      cwd,
      env: { ...process.env, ...environment },
      stdio: ["ignore", stdoutHandle.fd, stderrHandle.fd],
    });
    runningChecks.add(child);
    // `once` rejects when the child emits `error`, e.g. a missing owner directory.
    /** @type {unknown[]} */
    const closed = await once(child, "close").finally(() => {
      runningChecks.delete(child);
    });
    const [status, signal] = closed;
    code = typeof status === "number" ? status : 1;
    launchError = typeof signal === "string" ? `signal ${signal}` : "";
  } catch (error) {
    const details = isRecord(error) ? error : {};
    launchError = `${typeof details.code === "string" ? details.code : ""}: ${errorMessage(error)}`;
  } finally {
    await stdoutHandle.close();
    await stderrHandle.close();
  }
  return {
    code,
    launchError,
    stderr: await readFile(`${output}.stderr`, "utf-8"),
    stdout: await readFile(`${output}.stdout`, "utf-8"),
  };
};

/** @param {string} root - Active worktree. @param {string} cwd - Owner directory. @returns {string} PATH with owner-to-root node_modules/.bin first. */
const toolPath = (root, cwd) => {
  const bins = [];
  let current = cwd;
  while (current === root || current.startsWith(`${root}${path.sep}`)) {
    bins.push(path.join(current, "node_modules/.bin"));
    if (current === root) {
      break;
    }
    current = path.dirname(current);
  }
  return [...bins, process.env.PATH ?? ""].join(path.delimiter);
};

const stagedPaths = async () => {
  const { stdout } = await execFile(
    "git",
    ["diff", "--cached", "--name-status", "--find-renames", "-z"],
    { maxBuffer: stagedListingBuffer },
  );
  const entries = stdout.split("\0").filter(Boolean);
  /** @type {Set<string>} */
  const triggers = new Set();
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {Set<string>} */
  const deleted = new Set();
  for (let index = 0; index < entries.length; index += 2) {
    const status = entries[index];
    let file = entries[index + 1];
    if (status.startsWith("R") || status.startsWith("C")) {
      if (status.startsWith("R")) {
        triggers.add(file);
      }
      index += 1;
      file = entries[index + 1];
    }
    triggers.add(file);
    if (status === "D") {
      deleted.add(file);
    } else {
      files.add(file);
    }
  }
  return { deleted, files: [...files], triggers: [...triggers] };
};

/** @param {string} root - Active worktree. @returns {Promise<unknown>} Decoded settings, or undefined when missing or malformed. */
const readSettings = async (root) => {
  /** @type {unknown} */
  let settings;
  try {
    settings = JSON.parse(await readFile(path.join(root, ".devpunks/settings.json"), "utf-8"));
  } catch {
    // Missing or malformed settings leave the gate on; managed lint reports the settings problem.
  }
  return settings;
};

/** @param {string} root - Active worktree. @returns {Promise<boolean>} Whether settings declare `commitGate: "disabled"`. */
const commitGateDisabled = async (root) => {
  const settings = await readSettings(root);
  return isRecord(settings) && settings.commitGate === "disabled";
};

/** @param {unknown} settings - Decoded settings. @returns {string[]} Settings `lint.exclude` patterns. */
const lintExclude = (settings) =>
  isRecord(settings) && isRecord(settings.lint) && Array.isArray(settings.lint.exclude)
    ? settings.lint.exclude.filter((pattern) => typeof pattern === "string")
    : [];

const activeWorktreeRoot = async () => {
  const { stdout } = await execFile("git", ["rev-parse", "--show-toplevel"], {});
  return stdout.replace(/\n$/u, "");
};

/** @param {string} value - A filename passed through an explicit authored shell template. */
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * Run an expandable check with `{files-from}` set to the list file and `{files}` expanded in argument
 * batches that each stay within the command budget, in order; the first failing batch decides the
 * exit. Verbatim checks run once as authored.
 * @param {{ template: string, expand: boolean, files: readonly string[], cwd: string, list: string, output: string, root: string }} options - One deduplicated check, its staged list file, and output file prefix.
 */
const runCheck = async ({ template, expand, files, cwd, list, output, root }) => {
  const environment = { HI_STAGED_FILES_PATH: list, PATH: toolPath(root, cwd) };
  const command = expand ? template.replaceAll("{files-from}", shellQuote(list)) : template;
  const placeholders = expand ? command.split("{files}").length - 1 : 0;
  const batches =
    placeholders === 0 || files.length === 0
      ? [command]
      : batchBySize(
          files.map(shellQuote),
          (argument) => placeholders * (Buffer.byteLength(argument) + 1),
          commandBudget - Buffer.byteLength(command),
        ).map((batch) => command.replaceAll("{files}", batch.join(" ")));
  const results = [];
  for (const [index, batch] of batches.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- Batches of one check run in order to keep its output ordered and its load bounded.
    results.push(await run({ command: batch, cwd, environment, output: `${output}-${index}` }));
  }
  const failure = results.find((result) => result.code !== 0);
  return {
    code: failure?.code ?? 0,
    launchError: failure?.launchError ?? "",
    stderr: results.map((result) => result.stderr).join(""),
    stdout: results.map((result) => result.stdout).join(""),
  };
};

/** @returns {number} How many checks run at once: `HI_COMMIT_GATE_CONCURRENCY` when it is a positive integer, else 4. */
const concurrency = () => {
  const setting = Number(process.env.HI_COMMIT_GATE_CONCURRENCY);
  return Number.isInteger(setting) && setting > 0 ? setting : 4;
};

/**
 * Map `items` through `task` with at most `limit` tasks running at once; results keep item order.
 * @template T, R
 * @param {readonly T[]} items - Inputs in order.
 * @param {number} limit - Most tasks running at once.
 * @param {(item: T, index: number) => Promise<R>} task - Work for one item.
 * @returns {Promise<R[]>} One result per item, in item order.
 */
const mapBounded = async (items, limit, task) => {
  /** @type {R[]} */
  const results = Array.from({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // oxlint-disable-next-line no-await-in-loop -- Each worker runs its tasks one at a time; that is the bound.
      results[index] = await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/** @param {string} name - Public command option. */
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : (process.argv[index + 1] ?? null);
};

// Hidden changes: every check reads the working tree, so before the checks the gate moves every unstaged
// change of a tracked path into a per-worktree directory below the Git directory, writes the index
// version in its place, and puts the change back afterwards. Untracked files are never moved. The
// manifest is on disk before the first move, so an interrupted run can be recovered.

/** Hidden-state directory name, resolved per worktree by `git rev-parse --git-path`; creating it takes the lock. */
const hiddenStateName = "hi-commit-gate-hidden";
/** Signals that restore the hidden changes before the gate exits with 128 + the signal number. @type {readonly NodeJS.Signals[]} */
const interruptions = ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * @typedef {{ kind: "absent" } | { kind: "file", sha256: string } | { kind: "symlink", target: string } | { kind: "other" }} PathState
 * What a working-tree path holds: nothing, file bytes, a symlink target, or a directory or special file.
 */
/**
 * @typedef {object} HiddenEntry
 * @property {string} path - Root-relative tracked path with an unstaged change.
 * @property {boolean} present - Whether the working tree had an entry, which the backup then holds.
 * @property {PathState} [expected] - What the path holds once hidden; missing until hiding completed.
 */
/**
 * @typedef {object} HiddenManifest
 * @property {1} version - Manifest format.
 * @property {number | null} pid - The run hiding the changes; null once a restore left conflicts.
 * @property {string} root - Worktree the changes were hidden in.
 * @property {HiddenEntry[]} entries - Every planned entry.
 * @property {string[]} directories - Parent directories checkout-index created for deleted entries.
 */
/** @typedef {{ path: string, backup: string | null }} HiddenConflict */
/** @typedef {{ failed: boolean, hidden: number }} Restoration */

/** @param {unknown} error - A filesystem failure. @returns {boolean} Whether the path does not exist. */
const missingPath = (error) =>
  isRecord(error) && (error.code === "ENOENT" || error.code === "ENOTDIR");

/** @param {string} file - Absolute path. @returns {import("node:fs").Stats | null} Its own entry, or null when missing. */
const entryInfo = (file) => {
  try {
    return lstatSync(file);
  } catch (error) {
    if (missingPath(error)) {
      return null;
    }
    throw error;
  }
};

/** @param {string} file - Absolute path. @returns {PathState} What the path holds now. */
const pathState = (file) => {
  const info = entryInfo(file);
  if (info === null) {
    return { kind: "absent" };
  }
  if (info.isSymbolicLink()) {
    return { kind: "symlink", target: readlinkSync(file) };
  }
  if (info.isFile()) {
    return { kind: "file", sha256: createHash("sha256").update(readFileSync(file)).digest("hex") };
  }
  return { kind: "other" };
};

/** @param {PathState} left - One path state. @param {PathState} right - Another. @returns {boolean} Whether both hold the same content. */
const sameState = (left, right) =>
  left.kind === right.kind &&
  (left.kind !== "file" || (right.kind === "file" && left.sha256 === right.sha256)) &&
  (left.kind !== "symlink" || (right.kind === "symlink" && left.target === right.target));

/**
 * Move one entry without rewriting its bytes: a rename, or across devices a copy that keeps the mode
 * or the symlink target, then a removal. An existing non-directory destination is replaced.
 * @param {string} from - Absolute source. @param {string} to - Absolute destination.
 */
const moveEntry = (from, to) => {
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    renameSync(from, to);
    return;
  } catch (error) {
    if (!isRecord(error) || error.code !== "EXDEV") {
      throw error;
    }
  }
  const info = lstatSync(from);
  rmSync(to, { force: true });
  if (info.isSymbolicLink()) {
    symlinkSync(readlinkSync(from), to);
  } else {
    copyFileSync(from, to);
    chmodSync(to, info.mode);
  }
  unlinkSync(from);
};

/** @param {string} root - Active worktree. @param {readonly string[]} args - Git arguments for a NUL-separated listing. @returns {string[]} Root-relative paths. */
const gitPaths = (root, args) => {
  // A hook runs while `git commit` may hold the index lock: never refresh or write the index.
  const result = spawnSync("git", ["--no-optional-locks", ...args], {
    cwd: root,
    encoding: "utf-8",
    maxBuffer: stagedListingBuffer,
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      `Commit Gate could not run git ${args.join(" ")}: ${result.error === undefined ? result.stderr.trim() : errorMessage(result.error)}`,
    );
  }
  return result.stdout.split("\0").filter(Boolean);
};

/**
 * The parents of a tracked path that checkout-index must create. Checkout-index would delete an
 * existing non-directory parent (an untracked or ignored file or symlink), so such a path is not hidden.
 * @param {string} root - Active worktree. @param {string} file - Root-relative tracked path.
 * @returns {string[] | null} Missing parents, outermost first, or null when an existing parent is not a directory.
 */
const missingParents = (root, file) => {
  const parts = file.split("/").slice(0, -1);
  const parents = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
  for (const [index, parent] of parents.entries()) {
    const info = entryInfo(path.join(root, parent));
    if (info === null) {
      return parents.slice(index);
    }
    if (!info.isDirectory()) {
      return null;
    }
  }
  return [];
};

/**
 * Plan what the checks must not see: unstaged changes of tracked paths (modifications, deletions, mode
 * and type changes against `GIT_INDEX_FILE`, so `git commit -a` and `git commit <paths>` are honored).
 * Intent-to-add entries, submodules, untracked and ignored files, and working-tree directories stay as
 * they are.
 * @param {string} root - Active worktree.
 * @returns {{ entries: HiddenEntry[], directories: string[] }} Planned entries, and the parent directories checkout creates.
 */
const planHiddenChanges = (root) => {
  const changed = gitPaths(root, [
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    "--no-relative",
    "--ignore-submodules=all",
    "--diff-filter=MDT",
  ]);
  /** @type {HiddenEntry[]} */
  const entries = [];
  /** @type {Set<string>} */
  const directories = new Set();
  for (const file of changed) {
    const missing = missingParents(root, file);
    const info = missing?.length === 0 ? entryInfo(path.join(root, file)) : null;
    if (missing === null || info?.isDirectory() === true) {
      continue;
    }
    for (const directory of missing) {
      directories.add(directory);
    }
    entries.push({ path: file, present: info !== null });
  }
  return { directories: [...directories], entries };
};

/** @param {string} directory - Hidden-state directory. @param {HiddenManifest} manifest - Replaced atomically, so a reader never sees half of it. */
const writeManifest = (directory, manifest) => {
  const file = path.join(directory, "manifest.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};

/** @param {unknown} value - Decoded manifest field. @returns {value is PathState} */
const isPathState = (value) =>
  isRecord(value) &&
  (value.kind === "absent" ||
    value.kind === "other" ||
    (value.kind === "file" && typeof value.sha256 === "string") ||
    (value.kind === "symlink" && typeof value.target === "string"));

/** @param {unknown} value - Decoded manifest field. @returns {value is string} A root-relative path inside the worktree. */
const isRelativePath = (value) =>
  typeof value === "string" &&
  value !== "" &&
  !path.isAbsolute(value) &&
  !value.split("/").includes("..");

/** @param {unknown} value - Decoded manifest entry. @returns {value is HiddenEntry} */
const isHiddenEntry = (value) =>
  isRecord(value) &&
  isRelativePath(value.path) &&
  typeof value.present === "boolean" &&
  (value.expected === undefined || isPathState(value.expected));

/** @param {string} directory - Hidden-state directory. @returns {HiddenManifest | null} Its manifest, or null when missing or unreadable. */
const readManifest = (directory) => {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf-8"));
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !(value.pid === null || (typeof value.pid === "number" && Number.isInteger(value.pid))) ||
    typeof value.root !== "string" ||
    !Array.isArray(value.entries) ||
    !value.entries.every(isHiddenEntry) ||
    !Array.isArray(value.directories) ||
    !value.directories.every(isRelativePath)
  ) {
    return null;
  }
  return {
    directories: value.directories,
    entries: value.entries,
    pid: value.pid,
    root: value.root,
    version: 1,
  };
};

/**
 * Restore one entry. A path that no longer holds its expected hidden state was written during the
 * checks: it keeps that content and its backup stays (a conflict). Without an expected state hiding
 * never completed and no check ran, so whatever the path holds came from hiding itself.
 * @param {string} root - Active worktree. @param {string} directory - Hidden-state directory.
 * @param {HiddenEntry} entry - One hidden entry.
 * @returns {"restored" | "skipped" | "conflict"} The outcome; `skipped` for an entry never moved or already restored.
 */
const restoreEntry = (root, directory, entry) => {
  const target = path.join(root, entry.path);
  const current = pathState(target);
  const unchanged =
    entry.expected === undefined ? current.kind !== "other" : sameState(current, entry.expected);
  if (!entry.present) {
    if (current.kind === "absent") {
      return "skipped";
    }
    if (!unchanged) {
      return "conflict";
    }
    unlinkSync(target);
    return "restored";
  }
  const backup = path.join(directory, "files", entry.path);
  if (entryInfo(backup) === null) {
    return "skipped";
  }
  if (!unchanged) {
    return "conflict";
  }
  moveEntry(backup, target);
  return "restored";
};

/**
 * Put hidden changes back, synchronously and idempotently, then remove the now-empty directories
 * checkout created (innermost first). Without conflicts the hidden-state directory is removed;
 * otherwise it keeps the unrestored backups.
 * @param {string} root - Active worktree. @param {string} directory - Hidden-state directory.
 * @param {HiddenManifest} manifest - What was hidden.
 * @returns {{ conflicts: HiddenConflict[], restored: string[] }} Conflicting and restored paths.
 */
const restoreHidden = (root, directory, manifest) => {
  /** @param {HiddenEntry} entry - One hidden entry. @returns {[HiddenEntry, "restored" | "skipped" | "conflict"]} */
  const settle = (entry) => {
    try {
      return [entry, restoreEntry(root, directory, entry)];
    } catch {
      return [entry, "conflict"];
    }
  };
  const outcomes = manifest.entries.map(settle);
  for (const created of manifest.directories.toSorted().toReversed()) {
    try {
      rmdirSync(path.join(root, created));
    } catch {
      // A directory that is gone or still holds files stays as it is.
    }
  }
  const unrestored = outcomes
    .filter(([, outcome]) => outcome === "conflict")
    .map(([entry]) => entry);
  if (unrestored.length === 0) {
    rmSync(directory, { force: true, recursive: true });
  } else {
    writeManifest(directory, { ...manifest, entries: unrestored, pid: null });
  }
  return {
    conflicts: unrestored.map((entry) => {
      const backup = path.join(directory, "files", entry.path);
      return { backup: entryInfo(backup) === null ? null : backup, path: entry.path };
    }),
    restored: outcomes
      .filter(([, outcome]) => outcome === "restored")
      .map(([entry]) => entry.path)
      .toSorted(),
  };
};

/** @param {string} directory - Hidden-state directory. @param {readonly HiddenConflict[]} conflicts - Unrestored paths. @returns {string} The report. */
const describeConflicts = (directory, conflicts) =>
  [
    `Commit Gate could not restore ${conflicts.length === 1 ? "1 path" : `${conflicts.length} paths`} that changed while the checks ran; each keeps what was written during the checks:`,
    ...conflicts.map(
      (conflict) =>
        `  ${conflict.path} (${conflict.backup === null ? "it was deleted before the checks ran" : `original kept at ${conflict.backup}`})`,
    ),
    `Review these paths, recover what you need from ${path.join(directory, "files")}, then delete ${directory} and commit again.`,
    "",
  ].join("\n");

/** Write to standard error before the process exits, where buffered pipe writes may be lost. @param {string} text - Report. */
const writeErrorNow = (text) => {
  try {
    writeSync(2, text);
  } catch {
    process.stderr.write(text);
  }
};

/** This run's hidden changes, until they are restored. @type {{ root: string, directory: string, manifest: HiddenManifest } | null} */
let hiddenChanges = null;

/**
 * Restore this run's hidden changes once; later calls do nothing. Normal completion, errors, signal
 * handlers and the `exit` safety net all restore through it.
 * @param {(text: string) => void} write - Where conflicts are reported.
 * @returns {Restoration | null} The restoration, or null when nothing is hidden.
 */
const restoreHiddenChanges = (write) => {
  const state = hiddenChanges;
  if (state === null) {
    return null;
  }
  hiddenChanges = null;
  const hidden = state.manifest.entries.length;
  try {
    const { conflicts } = restoreHidden(state.root, state.directory, state.manifest);
    if (conflicts.length > 0) {
      write(describeConflicts(state.directory, conflicts));
    }
    return { failed: conflicts.length > 0, hidden };
  } catch (error) {
    write(
      `Commit Gate could not finish restoring hidden changes (${errorMessage(error)}); recover them from ${state.directory}.\n`,
    );
    return { failed: true, hidden };
  }
};

/** @param {NodeJS.Signals} signal - The interruption. */
const interrupt = (signal) => {
  for (const child of runningChecks) {
    child.kill(signal);
  }
  restoreHiddenChanges(writeErrorNow);
  process.exit(128 + (os.constants.signals[signal] ?? 0));
};

const exitSafetyNet = () => {
  if (restoreHiddenChanges(writeErrorNow)?.failed === true) {
    process.exitCode = 1;
  }
};

const guardHiddenChanges = () => {
  for (const signal of interruptions) {
    process.on(signal, interrupt);
  }
  process.on("exit", exitSafetyNet);
};

const releaseHiddenChanges = () => {
  for (const signal of interruptions) {
    process.off(signal, interrupt);
  }
  process.off("exit", exitSafetyNet);
};

/** @param {number} pid - Recorded process id. @returns {boolean} Whether that process is alive. */
const processAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isRecord(error) && error.code === "EPERM";
  }
};

/**
 * Handle a hidden-state directory left by another run: refuse while that run is alive, otherwise
 * restore from its manifest. A recovery never lets the commit continue, so the user reviews the
 * working tree first.
 * @param {string} root - Active worktree. @param {string} directory - Existing hidden-state directory.
 */
const recoverLeftover = (root, directory) => {
  const manifest = readManifest(directory);
  if (manifest === null) {
    process.stderr.write(
      `Commit Gate found ${directory} without a readable manifest.json; it may hold unstaged changes hidden by an interrupted run. Recover them from ${path.join(directory, "files")}, then delete ${directory} and commit again.\n`,
    );
    return;
  }
  if (manifest.pid !== null && manifest.pid !== process.pid && processAlive(manifest.pid)) {
    process.stderr.write(
      `Another Commit Gate run (pid ${manifest.pid}) is hiding unstaged changes in this worktree (${directory}); wait for it to finish, then commit again.\n`,
    );
    return;
  }
  const { conflicts, restored } = restoreHidden(root, directory, manifest);
  process.stderr.write(
    restored.length === 0
      ? `Commit Gate found the hidden state of an interrupted run in ${directory}; nothing needed restoring.\n`
      : `Commit Gate restored unstaged changes hidden by an interrupted run:\n${restored.map((file) => `  ${file}\n`).join("")}`,
  );
  if (conflicts.length > 0) {
    process.stderr.write(describeConflicts(directory, conflicts));
  }
  process.stderr.write("Review the working tree, then commit again.\n");
};

/**
 * Move each present entry into the backup, write the index version of every entry, then record what
 * each path holds once hidden and the parent directories checkout created.
 * @param {string} root - Active worktree. @param {string} directory - Hidden-state directory.
 * @param {HiddenManifest} manifest - Planned entries, already on disk; completed in place.
 */
const hideEntries = (root, directory, manifest) => {
  for (const entry of manifest.entries) {
    if (entry.present) {
      moveEntry(path.join(root, entry.path), path.join(directory, "files", entry.path));
    }
  }
  // Without -u the index is only read, never written or locked.
  const checkout =
    manifest.entries.length === 0
      ? null
      : spawnSync("git", ["checkout-index", "--force", "-z", "--stdin"], {
          cwd: root,
          encoding: "utf-8",
          input: manifest.entries.map((entry) => `${entry.path}\0`).join(""),
          maxBuffer: stagedListingBuffer,
        });
  manifest.directories = manifest.directories.filter(
    (created) => entryInfo(path.join(root, created))?.isDirectory() === true,
  );
  for (const entry of manifest.entries) {
    entry.expected = pathState(path.join(root, entry.path));
  }
  writeManifest(directory, manifest);
  if (checkout !== null && (checkout.error !== undefined || checkout.status !== 0)) {
    throw new Error(
      `Commit Gate could not hide unstaged changes: git checkout-index failed: ${checkout.error === undefined ? checkout.stderr.trim() : errorMessage(checkout.error)}`,
    );
  }
};

/**
 * Take the hidden-state directory as a lock, plan under it, write the manifest, then hide the planned
 * entries. A leftover directory is recovered instead; a failure while hiding restores before it is
 * rethrown.
 * @param {string} root - Active worktree. @param {string} directory - Hidden-state directory.
 * @returns {boolean} Whether the changes are hidden and the checks may run.
 */
const hide = (root, directory) => {
  try {
    mkdirSync(directory);
  } catch (error) {
    if (isRecord(error) && error.code === "EEXIST") {
      recoverLeftover(root, directory);
      return false;
    }
    throw error;
  }
  /** @type {HiddenManifest} */
  let manifest;
  try {
    const plan = planHiddenChanges(root);
    manifest = {
      directories: plan.directories,
      entries: plan.entries,
      pid: process.pid,
      root,
      version: 1,
    };
    writeManifest(directory, manifest);
  } catch (error) {
    // Nothing is hidden yet: release the lock.
    rmSync(directory, { force: true, recursive: true });
    throw error;
  }
  hiddenChanges = { directory, manifest, root };
  try {
    hideEntries(root, directory, manifest);
  } catch (error) {
    restoreHiddenChanges((text) => {
      process.stderr.write(text);
    });
    throw error;
  }
  return true;
};

/**
 * Hide every change the commit will not include, so each check reads exactly the staged content.
 * From taking the lock to recording the hidden state everything is synchronous under the signal
 * handlers, so a concurrent run never plans against hidden state and a signal is handled only once
 * the manifest is complete.
 * @param {string} root - Active worktree.
 * @returns {Promise<boolean>} Whether the checks may run; false after a reported leftover state.
 */
const hideUnstagedChanges = async (root) => {
  // `--git-path` prints a path relative to the directory Git ran in, or an absolute one in a linked worktree.
  const { stdout } = await execFile("git", ["rev-parse", "--git-path", hiddenStateName], {
    cwd: root,
  });
  const directory = path.resolve(root, stdout.replace(/\n$/u, ""));
  guardHiddenChanges();
  let hidden = false;
  try {
    hidden = hide(root, directory);
  } finally {
    if (!hidden) {
      releaseHiddenChanges();
    }
  }
  return hidden;
};

/**
 * Restore the hidden changes after the checks and settle the exit code: a conflict fails the gate,
 * and a failure says the checks saw only the staged content.
 * @param {number} code - Exit code of the checks.
 * @returns {number} Exit code of the gate.
 */
const settleHiddenChanges = (code) => {
  const restoration = restoreHiddenChanges((text) => {
    process.stderr.write(text);
  });
  releaseHiddenChanges();
  if (restoration === null) {
    return code;
  }
  if (restoration.failed) {
    return 1;
  }
  if (code !== 0 && restoration.hidden > 0) {
    process.stderr.write(
      `Commit Gate checks saw only the staged content: ${restoration.hidden} unstaged ${restoration.hidden === 1 ? "change was" : "changes were"} hidden during the checks and restored.\n`,
    );
  }
  return code;
};

/**
 * Route the staged paths to their owners' checks and run them.
 * @param {{ contracts: readonly import("./commit-gate-runner.d.ts").CommitGateRunnerContract[], staged: Awaited<ReturnType<typeof stagedPaths>>, worktreeRoot: string }} options - Contracts, staged paths, and the active worktree.
 * @returns {Promise<number>} 0 when every check passed, 1 otherwise.
 */
// oxlint-disable-next-line complexity -- The routing and coverage body moved unchanged from top-level module code, where complexity was not measured, so that hiding can restore in a finally.
const checkStaged = async ({ contracts, staged, worktreeRoot }) => {
  // Repository-mode checks cover every staged path outside the wiki, lint.exclude, and Managed Artifact
  // homes, including paths outside all Software Scopes.
  const exclude = lintExclude(await readSettings(worktreeRoot));
  const repositoryTriggers = contracts.some((contract) =>
    Object.values(contract.execution ?? {}).includes("repository"),
  )
    ? staged.triggers.filter((file) => !isManagedQualityPathExcluded({ exclude, path: file }))
    : [];
  const resolution = await loadManagedLint(worktreeRoot, staged.triggers);
  if (resolution.status === "disabled") {
    return 0;
  }
  if (resolution.status !== "ready") {
    throw new Error(resolution.diagnostics.join("\n"));
  }
  const routes = new Map(resolution.routes.map((route) => [route.scope, route]));
  const eligible = new Set(resolution.routes.flatMap((route) => route.files));
  staged.triggers = staged.triggers.filter(
    (file) =>
      eligible.has(file) ||
      resolution.routes.some(
        (route) =>
          route.triggered &&
          (route.inputs.includes(file) ||
            route.config === file ||
            file === ".devpunks/settings.json" ||
            file === ".devpunks/specs/lint/selection.json"),
      ),
  );
  staged.files = staged.files.filter((file) => eligible.has(file));
  if (staged.triggers.length === 0 && repositoryTriggers.length === 0) {
    return 0;
  }
  const complete = resolution.routes.some((route) => route.triggered)
    ? await loadManagedLint(worktreeRoot)
    : resolution;
  if (complete.status !== "ready") {
    throw new Error(complete.diagnostics.join("\n"));
  }
  /** @type {Map<string, {checks: {kind: string, owner: string}[], template: string, cwd: string, expand: boolean, files: string[]}>} */
  const commands = new Map();
  /** @type {readonly ("lint" | "formatCheck")[]} */
  const kinds = ["lint", "formatCheck"];
  const repositoryKinds = new Set(
    kinds.filter((kind) =>
      contracts.some((contract) => contract.execution?.[kind] === "repository"),
    ),
  );
  const covered = new Map(kinds.map((kind) => [kind, new Set()]));
  const coverageFailures = [];
  for (const contract of contracts) {
    const relativePath = path.posix.normalize(contract.path ?? ".");
    const ownerCwd = path.resolve(worktreeRoot, relativePath);
    const owner = contract.owner ?? ownerCwd;
    const route = routes.get(relativePath);
    const ownerTriggers = staged.triggers.filter(
      (file) =>
        (route?.files.includes(file) ?? false) ||
        (route?.triggered === true &&
          (route.inputs.includes(file) ||
            route.config === file ||
            file === ".devpunks/settings.json" ||
            file === ".devpunks/specs/lint/selection.json")),
    );
    const ownerFiles =
      route?.triggered === true
        ? (complete.routes.find((item) => item.scope === relativePath)?.files ?? [])
        : staged.files.filter((file) => route?.files.includes(file) ?? false);
    for (const kind of kinds) {
      const template = contract[kind];
      if (template === undefined) {
        continue;
      }
      const mode = contract.execution?.[kind];
      const triggers =
        mode === "repository"
          ? [...new Set([...repositoryTriggers, ...staged.triggers])]
          : ownerTriggers;
      const routedFiles = mode === "repository" ? staged.files : ownerFiles;
      const files = routedFiles.map((file) =>
        path.relative(ownerCwd, path.resolve(worktreeRoot, file)).split(path.sep).join("/"),
      );
      if (repositoryKinds.has(kind) && mode !== "repository") {
        continue;
      }
      if (triggers.length === 0 && mode !== "repository") {
        continue;
      }
      if (contract.execution !== undefined && !["files", "owner", "repository"].includes(mode)) {
        coverageFailures.push(
          `${kind} for ${owner} requires an execution mode of files, owner, or repository`,
        );
        continue;
      }
      const expandable = template.includes("{files}") || template.includes("{files-from}");
      if (mode === "files" && !expandable) {
        coverageFailures.push(
          `${kind} for ${owner} in files mode requires an explicit {files} or {files-from} placeholder`,
        );
        continue;
      }
      const fileMode = mode === undefined || mode === "files";
      // Deleted files leave nothing to check: an owner staged only through deletions passes its file checks.
      if (
        fileMode &&
        route?.triggered !== true &&
        triggers.every((file) => staged.deleted.has(file))
      ) {
        for (const file of triggers) {
          covered.get(kind).add(file);
        }
        continue;
      }
      if (fileMode && files.length === 0) {
        coverageFailures.push(
          `${kind} for ${owner} needs existing staged files: ${triggers.join(", ")}`,
        );
        continue;
      }
      // Owner and repository commands run verbatim; file lists expand only for files and legacy modes.
      let command = template;
      if (mode === "files") {
        command = template;
      } else if (mode === undefined) {
        const scopedTemplate = template.replace(/(?<prefix>^|\s)\.\s*$/u, "$<prefix>{files}");
        command =
          scopedTemplate.includes("{files}") || scopedTemplate.includes("{files-from}")
            ? scopedTemplate
            : `${scopedTemplate} -- {files}`;
      }
      for (const file of triggers) {
        covered.get(kind).add(file);
      }
      const key = JSON.stringify([ownerCwd, command, files]);
      const existing = commands.get(key);
      if (existing === undefined) {
        commands.set(key, {
          checks: [{ kind, owner }],
          cwd: ownerCwd,
          expand: fileMode,
          files,
          template: command,
        });
      } else {
        existing.checks.push({ kind, owner });
      }
    }
  }
  for (const kind of kinds) {
    const uncovered = staged.triggers.filter((file) => !covered.get(kind).has(file));
    if (uncovered.length > 0) {
      coverageFailures.push(`${kind} has no command for: ${uncovered.join(", ")}`);
    }
  }
  if (coverageFailures.length > 0) {
    throw new Error(
      `Commit Gate coverage missing:\n${coverageFailures.join("\n")}\nAdd the owning package to lint.scopes in .devpunks/settings.json, then run hi update to rebuild the Commit Gate contracts.`,
    );
  }
  // File lists travel through a temporary list file, never argv or the environment (#232).
  const scratch = await mkdtemp(path.join(os.tmpdir(), "hi-commit-gate-"));
  let results;
  try {
    results = await mapBounded([...commands.values()], concurrency(), async (command, index) => {
      const list = path.join(scratch, `${index}.files`);
      await writeFile(list, command.files.map((file) => `${file}\0`).join(""));
      return {
        ...command,
        ...(await runCheck({
          ...command,
          list,
          output: path.join(scratch, `${index}`),
          root: worktreeRoot,
        })),
      };
    });
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
  for (const result of results) {
    if (result.code === 0) {
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
    } else {
      for (const check of result.checks) {
        process.stderr.write(
          `Commit Gate ${check.kind} failed for ${check.owner} in ${result.cwd} (exit ${result.code})${result.launchError === "" ? "" : `: ${result.launchError}`}.\n`,
        );
      }
      process.stderr.write(`${result.stdout}${result.stderr}`);
    }
  }
  return results.some((result) => result.code !== 0) ? 1 : 0;
};

/**
 * Read the contracts, hide every change the commit will not include, run the checks against the
 * staged content, and restore the hidden changes. Every exit path returns instead of exiting, so the
 * restore always runs.
 * @returns {Promise<number>} The gate's exit code.
 */
const main = async () => {
  // Managed lint, in this process and in every check, then lists only files in the index: untracked
  // files are not part of the commit.
  process.env.HI_COMMIT_GATE = "1";
  const contractsPath = argument("--contracts");
  if (contractsPath === null) {
    console.error("Commit Gate runner requires --contracts <path>.");
    return 2;
  }
  try {
    const contractsContent = await readFile(contractsPath, "utf-8");
    /** @type {unknown} */
    const decodedContracts = JSON.parse(contractsContent);
    if (!Array.isArray(decodedContracts) || !decodedContracts.every(isContract)) {
      throw new Error("Commit Gate contracts must contain explicit lint and formatCheck commands.");
    }
    const contracts = decodedContracts;
    const worktreeRoot = await activeWorktreeRoot();
    // A local opt-out keeps working: settings are read from the working tree before anything is hidden.
    if (await commitGateDisabled(worktreeRoot)) {
      return 0;
    }
    const staged = await stagedPaths();
    if (staged.triggers.length === 0) {
      return 0;
    }
    if (!(await hideUnstagedChanges(worktreeRoot))) {
      return 1;
    }
    let code = 1;
    try {
      code = await checkStaged({ contracts, staged, worktreeRoot });
    } catch (error) {
      console.error(errorMessage(error));
    } finally {
      code = settleHiddenChanges(code);
    }
    return code;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
};

process.exitCode = await main();
