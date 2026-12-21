import { liveToken } from "@/lib/auth";
import { env } from "@/lib/env";
import { bad, json } from "@/lib/http";
import { ownerRoute } from "@/lib/route";

/** A short-lived, read-only token the phone uses to subscribe to its live Convex queries. Owner cookie required. */
export const GET = ownerRoute(() => {
  if (!env.convexUrl) {
    return bad("Convex is not configured", 503);
  }
  return json({ convexUrl: env.convexUrl, ...liveToken() });
});
