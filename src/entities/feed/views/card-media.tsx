"use client";
// A card's picture: the still or the video, scaled to fit, over a blurred copy that fills the letterbox (no flat black
// bands), or the card's text when it has no media. The box keeps its size before the media loads, so nothing shifts.
import Image from "next/image";
import { cn } from "@/ui/utils";

export interface MediaSource {
  readonly aspect: number | null;
  readonly kind: string;
  readonly media: string | null;
  readonly thumb: string | null;
}

interface CardMediaProps {
  readonly className?: string;
  /** Play the video as soon as it can (the front card); others wait for a tap or hover. */
  readonly autoPlay?: boolean;
  /** Show browser controls (the details sheet). */
  readonly controls?: boolean;
  /** "contain" fits the whole picture (deck, details); "cover" fills a tile. */
  readonly fit?: "contain" | "cover";
  /** Shown when there is no media: the title or the first line of text. */
  readonly fallback: string;
  readonly muted?: boolean;
  readonly source: MediaSource;
  readonly videoRef?: React.Ref<HTMLVideoElement>;
}

export const CardMedia = ({
  autoPlay = false,
  className,
  controls = false,
  fallback,
  fit = "contain",
  muted = true,
  source,
  videoRef,
}: CardMediaProps) => {
  const { kind, media, thumb } = source;
  if (media === null) {
    return (
      <div
        className={cn(
          "flex size-full items-center justify-center bg-muted p-6 text-center text-balance text-lg font-medium text-muted-foreground",
          className,
        )}
      >
        <span className="line-clamp-6">{fallback}</span>
      </div>
    );
  }
  const backdrop = kind === "video" ? thumb : media;
  return (
    <div className={cn("relative size-full overflow-hidden bg-black", className)}>
      {fit === "contain" && backdrop !== null && (
        <Image
          alt=""
          aria-hidden="true"
          className="scale-110 object-cover opacity-50 blur-2xl"
          fill
          src={backdrop}
          unoptimized
        />
      )}
      {kind === "video" ? (
        // oxlint-disable-next-line jsx-a11y/media-has-caption -- drafted clips carry no caption files; the post text is shown beside them
        <video
          autoPlay={autoPlay}
          className={cn(
            "relative size-full",
            fit === "contain" ? "object-contain" : "object-cover",
          )}
          controls={controls}
          loop
          muted={muted}
          playsInline
          poster={thumb ?? undefined}
          preload={autoPlay || controls ? "metadata" : "none"}
          ref={videoRef}
          src={media}
        />
      ) : (
        <Image
          alt=""
          className={fit === "contain" ? "object-contain" : "object-cover"}
          draggable={false}
          fill
          loading={autoPlay ? "eager" : "lazy"}
          src={media}
          unoptimized
        />
      )}
    </div>
  );
};
