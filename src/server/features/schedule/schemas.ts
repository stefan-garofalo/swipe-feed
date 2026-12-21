// The body of POST /api/settings, read the way the route always read it (any JSON value; the rule checks it).
import { Loose, LooseStruct } from "@convex/lib/json";

export const SettingsBody = LooseStruct({ spacingMin: Loose });
