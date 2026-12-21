// Copy text to the clipboard; answers whether it worked (no clipboard permission, or an insecure page).
import * as Effect from "effect/Effect";
import { runTask } from "@/integrations/effect";

export const copyText = (text: string) =>
  runTask(
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
  );
