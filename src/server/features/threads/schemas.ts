// Request bodies of the thread routes. Bodies the Convex rules decode themselves (the thread sheet's actions, the
// agent's drafted thread) pass through as JSON.
import { LooseStruct, Text } from "@convex/lib/json";

/** POST /api/agent/thread-split. */
export const SplitBody = LooseStruct({ id: Text() });
