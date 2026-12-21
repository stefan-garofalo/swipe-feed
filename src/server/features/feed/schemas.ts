// Request bodies of the feed routes, read the way they always were (`String(body.id ?? "")`, `body.items ?? []`).
// Bodies the Convex rules decode themselves (decide, defer, heartbeat) pass through as JSON.
import { Loose, LooseStruct, Text } from "@convex/lib/json";

/** POST /api/restore. */
export const RestoreBody = LooseStruct({ id: Text() });

/** POST /api/agent/items: `{ items: [...] }`. */
export const UpsertBody = LooseStruct({ items: Loose });
