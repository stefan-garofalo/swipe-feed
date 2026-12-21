// Play a video and ignore a refused autoplay (low-power mode, no gesture yet): the poster stays.
import * as Effect from "effect/Effect";
import { runTask } from "@/integrations/effect";

export const playVideo = (video: HTMLVideoElement | null) => {
  if (video !== null) {
    void runTask(Effect.tryPromise(() => video.play()).pipe(Effect.ignore));
  }
};
