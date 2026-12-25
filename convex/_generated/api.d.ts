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
import type * as handoff from "../handoff.js";
import type * as kv from "../kv.js";
import type * as lib_agent from "../lib/agent.js";
import type * as lib_changeplan from "../lib/changeplan.js";
import type * as lib_config from "../lib/config.js";
import type * as lib_db from "../lib/db.js";
import type * as lib_effect_auth from "../lib/effect/auth.js";
import type * as lib_effect_errors from "../lib/effect/errors.js";
import type * as lib_effect_run from "../lib/effect/run.js";
import type * as lib_effect_services from "../lib/effect/services.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_events from "../lib/events.js";
import type * as lib_feed from "../lib/feed.js";
import type * as lib_handoff from "../lib/handoff.js";
import type * as lib_json from "../lib/json.js";
import type * as lib_rejections from "../lib/rejections.js";
import type * as lib_requests from "../lib/requests.js";
import type * as lib_schedule_slots from "../lib/schedule/slots.js";
import type * as lib_schedule_spacing from "../lib/schedule/spacing.js";
import type * as lib_schedule_when from "../lib/schedule/when.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_threads from "../lib/threads.js";
import type * as live from "../live.js";
import type * as media from "../media.js";
import type * as migrate from "../migrate.js";
import type * as owner from "../owner.js";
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
  handoff: typeof handoff;
  kv: typeof kv;
  "lib/agent": typeof lib_agent;
  "lib/changeplan": typeof lib_changeplan;
  "lib/config": typeof lib_config;
  "lib/db": typeof lib_db;
  "lib/effect/auth": typeof lib_effect_auth;
  "lib/effect/errors": typeof lib_effect_errors;
  "lib/effect/run": typeof lib_effect_run;
  "lib/effect/services": typeof lib_effect_services;
  "lib/errors": typeof lib_errors;
  "lib/events": typeof lib_events;
  "lib/feed": typeof lib_feed;
  "lib/handoff": typeof lib_handoff;
  "lib/json": typeof lib_json;
  "lib/rejections": typeof lib_rejections;
  "lib/requests": typeof lib_requests;
  "lib/schedule/slots": typeof lib_schedule_slots;
  "lib/schedule/spacing": typeof lib_schedule_spacing;
  "lib/schedule/when": typeof lib_schedule_when;
  "lib/text": typeof lib_text;
  "lib/threads": typeof lib_threads;
  live: typeof live;
  media: typeof media;
  migrate: typeof migrate;
  owner: typeof owner;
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
