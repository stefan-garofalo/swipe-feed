// Request bodies of the request routes, read the way they always were (`String(body.id ?? "")`, `body.ids ?? null`).
// Bodies the Convex rules decode themselves (the agent's status report) pass through as JSON.
import { Loose, LooseStruct, Text } from "@convex/lib/json";

/** POST /api/request: cancel (Undo), retry or reschedule a waiting post. */
export const ActionBody = LooseStruct({ action: Text(), id: Text(), scheduleAt: Loose });

/** POST /api/reorder. */
export const ReorderBody = LooseStruct({ ids: Loose });

/** POST /api/batch: "make more drafts" (count and text are clamped in Convex). */
export const BatchBody = LooseStruct({ count: Loose, images: Loose, text: Text() });

/** POST /api/agent/claim and /api/agent/cancel. */
export const IdBody = LooseStruct({ id: Text() });
