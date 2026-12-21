/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agent from "../agent.js";
import type * as crons from "../crons.js";
import type * as feed from "../feed.js";
import type * as kv from "../kv.js";
import type * as lib_agent from "../lib/agent.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_config from "../lib/config.js";
import type * as lib_db from "../lib/db.js";
import type * as lib_events from "../lib/events.js";
import type * as lib_feed from "../lib/feed.js";
import type * as lib_rejections from "../lib/rejections.js";
import type * as lib_requests from "../lib/requests.js";
import type * as lib_server from "../lib/server.js";
import type * as lib_threads from "../lib/threads.js";
import type * as live from "../live.js";
import type * as media from "../media.js";
import type * as migrate from "../migrate.js";
import type * as publisher from "../publisher.js";
import type * as push from "../push.js";
import type * as rejections from "../rejections.js";
import type * as requests from "../requests.js";
import type * as schedule from "../schedule.js";
import type * as threads from "../threads.js";
import type * as webhooks from "../webhooks.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agent: typeof agent;
  crons: typeof crons;
  feed: typeof feed;
  kv: typeof kv;
  "lib/agent": typeof lib_agent;
  "lib/auth": typeof lib_auth;
  "lib/config": typeof lib_config;
  "lib/db": typeof lib_db;
  "lib/events": typeof lib_events;
  "lib/feed": typeof lib_feed;
  "lib/rejections": typeof lib_rejections;
  "lib/requests": typeof lib_requests;
  "lib/server": typeof lib_server;
  "lib/threads": typeof lib_threads;
  live: typeof live;
  media: typeof media;
  migrate: typeof migrate;
  publisher: typeof publisher;
  push: typeof push;
  rejections: typeof rejections;
  requests: typeof requests;
  schedule: typeof schedule;
  threads: typeof threads;
  webhooks: typeof webhooks;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
