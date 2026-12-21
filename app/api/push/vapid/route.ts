import { ownerRoute } from "@/lib/route";
import { bad, json } from "@/lib/http";
import { pushConfigured, vapidConfig } from "@/lib/push";

/** Public VAPID key for PushManager.subscribe. */
export const GET = ownerRoute(() => {
  const cfg = vapidConfig();
  if (!cfg) {
    return bad(
      "Web Push is not configured (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)",
      503,
    );
  }
  return json({ configured: pushConfigured(), ok: true, publicKey: cfg.publicKey });
});
