import "server-only";
// Server reader for the owner gate: is the request's session cookie a valid, unexpired owner session?
import * as Effect from "effect/Effect";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/server/features/auth/contract";
import { Auth } from "@/server/features/auth/service";
import { runServerProgram } from "@/server/platform/effect/runtime";

export const hasOwnerSession = async () => {
  const store = await cookies();
  const value = store.get(SESSION_COOKIE)?.value;
  return await runServerProgram(
    Effect.gen(function* () {
      const auth = yield* Auth;
      return yield* auth.isOwnerSession(value);
    }),
  );
};
