"use client";
// One post of a thread in the editor: its number, its media, the text (with the piece's caption options), its X length,
// and moving or removing it.
import { ArrowDownIcon, ArrowUpIcon, PlayIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { xLength } from "@convex/lib/text";
import { captionOptions, CardMedia } from "@/entities/feed";
import type { Part } from "@/entities/feed";
import { playVideo } from "@/modules/device";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Field, FieldDescription } from "@/ui/field";
import { Textarea } from "@/ui/textarea";
import { Toggle } from "@/ui/toggle";
import { cn } from "@/ui/utils";

/** A part being edited, with a key of its own so React keeps its field while parts move. */
export interface DraftPart extends Part {
  readonly key: string;
}

interface ThreadPartProps {
  readonly captionMax: number;
  readonly index: number;
  readonly onChange: (text: string) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly part: DraftPart;
  readonly total: number;
}

const PartMedia = ({ part }: { readonly part: DraftPart }) => {
  const [playing, setPlaying] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  if (part.media === null) {
    return null;
  }
  const ratio = part.aspect === null || part.aspect <= 0 ? 1 : 1 / part.aspect;
  const toggle = () => {
    const video = box.current?.querySelector("video") ?? null;
    if (video === null) {
      return;
    }
    if (video.paused) {
      playVideo(video);
      setPlaying(true);
    } else {
      video.pause();
      setPlaying(false);
    }
  };
  return (
    <div
      className="relative w-24 shrink-0 overflow-hidden rounded-lg bg-black"
      ref={box}
      style={{ aspectRatio: String(Math.max(0.5, Math.min(ratio, 2))) }}
    >
      <CardMedia fallback="" fit="cover" source={part} />
      {part.kind === "video" && (
        <Button
          aria-label={playing ? "Pause" : "Play"}
          className="absolute inset-0 m-auto rounded-full"
          onClick={toggle}
          size="icon-lg"
          variant="secondary"
        >
          {playing ? <XIcon /> : <PlayIcon />}
        </Button>
      )}
    </div>
  );
};

export const ThreadPart = ({
  captionMax,
  index,
  onChange,
  onMove,
  onRemove,
  part,
  total,
}: ThreadPartProps) => {
  const [typed, setTyped] = useState(false);
  const length = xLength(part.text.trim());
  const options = captionOptions(part.alts, part.text);
  const over = length > captionMax;
  return (
    <div className="flex gap-3" data-testid="thread-part">
      <Badge className="mt-1 size-6 shrink-0 justify-center rounded-full px-0" variant="secondary">
        {index + 1}
      </Badge>
      <Field className="min-w-0 flex-1 gap-2" data-invalid={over}>
        <div className="flex gap-2">
          <PartMedia part={part} />
          <Textarea
            aria-invalid={over}
            aria-label={`Post ${index + 1}`}
            autoCapitalize="sentences"
            className="min-h-20 flex-1"
            data-testid="thread-part-text"
            onChange={(event) => {
              setTyped(true);
              onChange(event.target.value);
            }}
            placeholder={part.media === null ? "Text post" : "Text for this post"}
            spellCheck
            value={part.text}
          />
        </div>
        {options.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {options.map((option) => (
              <Toggle
                className="h-auto justify-start py-1.5 text-left text-xs whitespace-normal"
                key={option}
                onPressedChange={() => {
                  const current = part.text.trim();
                  onChange(current === "" || !typed ? option : `${current}\n\n${option}`);
                }}
                pressed={false}
                size="sm"
                variant="outline"
              >
                {option}
              </Toggle>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1">
          <FieldDescription className={cn("mr-auto tabular-nums", over && "text-destructive")}>
            {part.num === null ? "Text" : `#${part.num}`} · {length} / {captionMax}
          </FieldDescription>
          <Button
            aria-label="Move up"
            disabled={index === 0}
            onClick={() => {
              onMove(-1);
            }}
            size="icon-lg"
            variant="ghost"
          >
            <ArrowUpIcon />
          </Button>
          <Button
            aria-label="Move down"
            disabled={index === total - 1}
            onClick={() => {
              onMove(1);
            }}
            size="icon-lg"
            variant="ghost"
          >
            <ArrowDownIcon />
          </Button>
          <Button
            aria-label="Remove from thread"
            disabled={total < 2}
            onClick={onRemove}
            size="icon-lg"
            variant="ghost"
          >
            <XIcon />
          </Button>
        </div>
      </Field>
    </div>
  );
};
