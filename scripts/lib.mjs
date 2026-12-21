// Shared helpers for the agent CLIs: config from .env in the repo root, and calls to the app's agent API.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
for (const line of (fs.existsSync(path.join(ROOT, ".env"))
  ? fs.readFileSync(path.join(ROOT, ".env"), "utf-8")
  : ""
).split("\n")) {
  const m = line.match(/^\s*(?<key>[A-Z_][A-Z0-9_]*)\s*=\s*(?<value>.*?)\s*$/u);
  if (m && process.env[m.groups.key] === undefined) {
    process.env[m.groups.key] = m.groups.value.replaceAll(/^["']|["']$/gu, "");
  }
}
export const PIECES = path.resolve(ROOT, process.env.PIECES_DIR || "pieces");
export const FEED_URL = (process.env.FEED_URL || process.env.APP_URL || "").replace(/\/$/u, "");
const TOKEN = process.env.AGENT_TOKEN || process.env.FEED_TOKEN || "";

export const die = (msg) => {
  console.error(`feed: ${msg}`);
  process.exit(1);
};

/** The leading base-10 integer of a string, read exactly as Number.parseInt(s, 10) reads it (NaN when there is none). */
export const leadingInt = (s) => {
  const digits = /^\s*(?<digits>[+-]?\d+)/u.exec(String(s))?.groups?.digits;
  return digits === undefined ? Number.NaN : Number(digits);
};

/** One try of an api() call; on a retryable failure it waits and makes the next try (up to 4 in all). */
const attemptCall = async (p, method, body, timeout, attempt) => {
  try {
    const headers = { authorization: `Bearer ${TOKEN}` };
    if (body) {
      headers["content-type"] = "application/json";
    }
    const r = await fetch(FEED_URL + p, {
      body: body ? JSON.stringify(body) : undefined,
      headers,
      method,
      signal: AbortSignal.timeout(timeout),
    });
    const text = await r.text();
    if (!r.ok) {
      throw Object.assign(new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 300)}`), {
        status: r.status,
      });
    }
    return text ? JSON.parse(text) : {};
  } catch (error) {
    if (attempt >= 4 || (error.status && error.status < 500 && error.status !== 429)) {
      throw error;
    }
    await delay(1500 * attempt);
    return attemptCall(p, method, body, timeout, attempt + 1);
  }
};

/** JSON call to the app with the agent token. Retries network errors, 5xx and 429. */
export const api = (p, { method = "GET", body, timeout = 60_000 } = {}) => {
  if (!FEED_URL) {
    die("set FEED_URL (your Vercel URL) in .env");
  }
  if (!TOKEN) {
    die("set AGENT_TOKEN in .env");
  }
  return attemptCall(p, method, body, timeout, 1);
};

/** Download something the app serves (media, reference images) with the agent token. */
export const download = async (p, file) => {
  const r = await fetch(FEED_URL + p, {
    headers: { authorization: `Bearer ${TOKEN}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) {
    throw new Error(`GET ${p} -> ${r.status}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = await r.arrayBuffer();
  fs.writeFileSync(file, Buffer.from(bytes));
  return file;
};

export const pieceDirs = () =>
  fs.existsSync(PIECES)
    ? fs
        .readdirSync(PIECES)
        .filter((d) => fs.existsSync(path.join(PIECES, d, "meta.json")))
        .toSorted()
    : [];
export const findPiece = (arg) => {
  if (!arg) {
    return null;
  }
  if (fs.existsSync(path.join(arg, "meta.json"))) {
    return path.resolve(arg);
  }
  const name = pieceDirs().find((d) => d === arg || leadingInt(d) === leadingInt(arg));
  return name ? path.join(PIECES, name) : null;
};
