// What sign-in reads: the passcode field (JSON or form body) and the stored count of wrong passcodes.
import { LooseStruct, Text } from "@convex/lib/json";
import * as Schema from "effect/Schema";

/** A JSON sign-in body; a missing or non-text passcode reads the way `String(body.passcode ?? "")` did. */
export const LoginBody = LooseStruct({ passcode: Text() });

/** kv 'login_fail': wrong passcodes since `since` (ms). Anything else reads as no failures yet. */
const FailsSchema = Schema.Struct({ n: Schema.Finite, since: Schema.Finite });
export type Fails = typeof FailsSchema.Type;

export const decodeFails = Schema.decodeUnknownOption(FailsSchema);
