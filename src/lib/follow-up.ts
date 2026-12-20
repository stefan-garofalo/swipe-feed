// Work that runs after the response is sent (next/server after()): publish a "Post now" once its undo hold is over,
// and relay edit/batch requests to the pipeline webhook. The cron is the backstop for both.
import type { DB } from './db';
import { publishAfterHold } from './publish';
import { relay } from './webhook';

type After = (task: () => Promise<unknown>) => void;

export async function followUp(res: Response, db: DB, after: After, { publishId }: { publishId?: string } = {}) {
  if (!res.ok) return res;
  const b = await res.clone().json().catch(() => null) as { requestId?: string; runAt?: string; when?: string; relay?: boolean; duplicate?: boolean } | null;
  if (publishId) after(() => publishAfterHold(publishId, null));
  else if (b?.requestId && b.when === 'now' && !b.duplicate) after(() => publishAfterHold(b.requestId!, b.runAt));
  if (b?.requestId && b.relay) after(() => relay(db, b.requestId!));
  return res;
}
