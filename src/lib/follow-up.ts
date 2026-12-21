// Work that runs after the response is sent (next/server after()): publish a "Post now" once its undo hold is over,
// and relay edit/batch requests to the pipeline webhook. The cron is the backstop for both.
import type { Backend } from "./backend";
import { publishAfterHold } from "./publish";
import { relay } from "./webhook";

type After = <T>(task: () => Promise<T>) => void;
interface Body {
  duplicate?: boolean;
  relay?: boolean;
  requestId?: string;
  runAt?: string;
  when?: string;
}

export const followUp = async (
  response: Response,
  backend: Backend,
  after: After,
  { publishId }: { publishId?: string } = {},
) => {
  if (!response.ok) {
    return response;
  }
  // SAFETY: every route that calls followUp answers with this JSON shape (or ignores the extra fields).
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as Body | null;
  const requestId = body?.requestId;
  if (publishId) {
    after(() => publishAfterHold(publishId, null));
  } else if (requestId && body.when === "now" && !body.duplicate) {
    after(() => publishAfterHold(requestId, body.runAt));
  }
  if (requestId && body.relay) {
    after(() => relay(backend, requestId));
  }
  return response;
};
