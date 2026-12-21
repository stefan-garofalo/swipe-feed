// Wiring for the routes: the X client from env, Blob as the media source, Convex as the store.
import { getBackend } from "../backend";
import type { Backend } from "../backend";
import { nowMs, sleep } from "../clock";
import { env } from "../env";
import { readBlob } from "../media";
import { createDryRunClient, createXClient } from "../x/client";
import type { XApi } from "../x/client";
import { getAccessToken } from "../x/token-store";
import { publishOne } from "./publisher";
import type { PublishDeps } from "./publisher";

/** Dry run needs no X tokens. Otherwise tokens are fetched (and refreshed) only when a post actually goes out. */
export const xFor = (backend: Backend): XApi => {
  if (env.dryRun) {
    return createDryRunClient((message, data) => {
      console.log("[x dry-run]", message, JSON.stringify(data));
    });
  }
  const base = process.env.X_API_BASE || undefined;
  return createXClient({
    baseUrl: base,
    token: ({ force } = {}) => getAccessToken(backend, { force, http: { base } }),
  });
};

export const deps = (): PublishDeps => {
  const backend = getBackend();
  return {
    backend,
    handle: env.xHandle,
    log: (message, data) => {
      console.log("[publisher]", message, JSON.stringify(data ?? {}));
    },
    readMedia: readBlob,
    x: xFor(backend),
  };
};

/** "Post now": wait out the undo hold inside the same function (next/server after()), then publish just that request. */
export const publishAfterHold = async (
  requestId: string,
  runAt: string | null | undefined,
  budgetMs = 250_000,
) => {
  const start = nowMs();
  const wait = Math.max(0, (runAt ? Date.parse(runAt) : start) - start) + 1500;
  // longer holds are left to the cron
  if (wait > 90_000) {
    return;
  }
  await sleep(wait);
  try {
    await publishOne(deps(), requestId, start + budgetMs);
  } catch (error) {
    console.error("publish after hold", error);
  }
};

export { publishDue } from "./publisher";
