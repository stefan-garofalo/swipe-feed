import { api } from "@convex/_generated/api";
import { checkPasscode, makeSession, SESSION_COOKIE, sameOrigin } from "@/lib/auth";
import { getBackend } from "@/lib/backend";
import { nowMs, sleep } from "@/lib/clock";
import { bad, errorResponse, json } from "@/lib/http";
import { field, isNumber, record } from "@/lib/json";
import type { Json } from "@/lib/json";

const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;

interface Fails {
  n: number;
  since: number;
}

/** The stored failure count; anything else reads as no failures yet. */
const failsOf = (value: Json | undefined): Fails | undefined => {
  const n = field(value, "n");
  const since = field(value, "since");
  return isNumber(n) && isNumber(since) ? { n, since } : undefined;
};

const passcodeOf = async (request: Request) => {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    const body = record(await request.json().catch(() => ({})));
    return String(body.passcode ?? "");
  }
  const form = await request.formData();
  return String(form.get("passcode") ?? "");
};

export const POST = async (request: Request) => {
  try {
    if (!sameOrigin(request)) {
      return bad("cross-site request refused", 403);
    }
    const passcode = await passcodeOf(request);
    const backend = getBackend();
    const row = await backend.query(api.kv.get, { k: "login_fail" });
    const stored = failsOf(row?.v);
    const fails = stored && nowMs() - stored.since < WINDOW_MS ? stored : { n: 0, since: nowMs() };
    if (fails.n >= MAX_FAILS) {
      return bad("Too many wrong passcodes. Try again in 15 minutes.", 429);
    }
    if (!checkPasscode(passcode)) {
      await backend.mutation(api.kv.set, {
        k: "login_fail",
        v: { n: fails.n + 1, since: fails.since },
      });
      await sleep(400);
      return bad("Wrong passcode", 401);
    }
    await backend.mutation(api.kv.set, { k: "login_fail", v: { n: 0, since: nowMs() } });
    const session = makeSession();
    const response = json({ ok: true });
    response.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(session.value)}; Path=/; Expires=${session.expires.toUTCString()}; HttpOnly; Secure; SameSite=Lax`,
    );
    return response;
  } catch (error) {
    return errorResponse(error);
  }
};
