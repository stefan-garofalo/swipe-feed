// Keep receiving a pointer's moves after it leaves the element. A pointer that is already gone (a cancelled or
// synthetic touch) cannot be captured; the drag then works without capture.
import * as Effect from "effect/Effect";
import { runNow } from "@/integrations/effect";

export const capturePointer = (element: Element, pointerId: number) => {
  runNow(
    Effect.try(() => {
      if (!element.hasPointerCapture(pointerId)) {
        element.setPointerCapture(pointerId);
      }
    }).pipe(Effect.ignore),
  );
};
