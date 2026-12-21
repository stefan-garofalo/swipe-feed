// @ts-check
// CLI settings. The feed CLIs read the real environment first and `.env` in the repo root second, exactly as the
// old loader did: it set a `.env` variable only when the environment did not have it (even as an empty string).
import path from "node:path";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { CliFailure } from "./failure.mjs";
import { exists, readText } from "./files.mjs";

/** The repo root (scripts/lib/../..). */
export const ROOT = path.resolve(import.meta.dirname, "..", "..");

const ENV_LINE = /^\s*(?<key>[A-Z_][A-Z0-9_]*)\s*=\s*(?<value>.*?)\s*$/u;

/**
 * The `KEY=value` lines of a `.env` file, one leading and one trailing quote removed. Other lines are ignored, and the
 * first line of a name wins.
 * @param {string} text the file's text
 * @returns {ReadonlyMap<string, string>} the variables in file order
 */
export const parseDotEnv = (text) => {
  /** @type {Map<string, string>} */
  const entries = new Map();
  for (const line of text.split("\n")) {
    const groups = ENV_LINE.exec(line)?.groups;
    const key = groups?.key;
    const value = groups?.value;
    if (key !== undefined && value !== undefined && !entries.has(key)) {
      entries.set(key, value.replaceAll(/^["']|["']$/gu, ""));
    }
  }
  return entries;
};

/**
 * Environment variables by name, as `process.env` holds them.
 * @typedef {{ readonly [name: string]: string | undefined }} Environment
 */

/**
 * The settings source: every variable the environment has (an empty one too), then the `.env` ones it lacks.
 * @param {Environment} env the real environment
 * @param {string} dotEnv the `.env` file's text ("" when there is none)
 * @returns {ConfigProvider.ConfigProvider} the provider the CLI's `Config` reads
 */
export const configProvider = (env, dotEnv) => {
  const merged = new Map(parseDotEnv(dotEnv));
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      merged.set(key, value);
    }
  }
  return ConfigProvider.fromEnvRecord(Object.fromEntries(merged));
};

/**
 * Reads `.env` in the repo root (when there is one) behind the environment.
 * @param {Environment} env the real environment
 * @returns {Effect.Effect<ConfigProvider.ConfigProvider, CliFailure>} the provider
 */
export const loadDotEnv = (env) =>
  Effect.gen(function* () {
    const file = path.join(ROOT, ".env");
    const text = (yield* exists(file)) ? yield* readText(file) : "";
    return configProvider(env, text);
  });

/**
 * @param {string} name a variable
 * @returns {Config.Config<string>} its value, "" when unset
 */
const text = (name) => Config.String(name).pipe(Config.withDefault(""));

/**
 * @typedef {object} AgentTarget
 * @property {string} url the app's URL without a trailing slash
 * @property {Redacted.Redacted} token the agent token
 */

const targetConfig = Config.all({
  agentToken: text("AGENT_TOKEN"),
  appUrl: text("APP_URL"),
  feedToken: text("FEED_TOKEN"),
  feedUrl: text("FEED_URL"),
});

/** The app the agent CLI talks to. Read on the first API call, so `feed new` works without it. */
export const agentTarget = Effect.gen(function* () {
  const { agentToken, appUrl, feedToken, feedUrl } = yield* Effect.orDie(targetConfig);
  const url = (feedUrl === "" ? appUrl : feedUrl).replace(/\/$/u, "");
  const token = agentToken === "" ? feedToken : agentToken;
  if (url === "") {
    return yield* new CliFailure({ message: "set FEED_URL (your Vercel URL) in .env" });
  }
  if (token === "") {
    return yield* new CliFailure({ message: "set AGENT_TOKEN in .env" });
  }
  /** @type {AgentTarget} */
  const target = { token: Redacted.make(token), url };
  return target;
});

/** The drafts folder: PIECES_DIR (relative to the repo root) or `pieces/`. */
export const piecesDir = Effect.orDie(text("PIECES_DIR")).pipe(
  Effect.map((dir) => path.resolve(ROOT, dir === "" ? "pieces" : dir)),
);
