import { ownerRoute } from "@/lib/route";
import { json } from "@/lib/http";
import { revoke } from "@/lib/x/oauth2";
import { clientCreds, connectionStatus, disconnect } from "@/lib/x/token-store";

/** Forget the X account here and revoke its tokens at X. */
export const POST = ownerRoute(async (_req, db) => {
  const t = await disconnect(db);
  const c = clientCreds();
  const http = { base: process.env.X_API_BASE || undefined };
  if (t && c) {
    if (t.refresh) {
      await revoke(c, t.refresh, "refresh_token", http);
    }
    await revoke(c, t.access, "access_token", http);
  }
  return json({ ok: true, x: await connectionStatus(db) });
});
