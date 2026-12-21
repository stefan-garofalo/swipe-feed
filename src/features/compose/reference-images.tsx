"use client";
// Reference images for a request to the agent: up to eight, picked from the phone's photos, shown at once and uploaded
// in the background. A request waits until every upload has finished.
import { ImagePlusIcon, XIcon } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Outcome } from "@/integrations/effect";
import { Button } from "@/ui/button";
import { Spinner } from "@/ui/spinner";

export const MAX_REFS = 8;

interface Ref {
  readonly id: number;
  readonly key: string | null;
  readonly preview: string;
}

export type Upload = (file: File) => Promise<Outcome<string>>;

/** The images being attached: their uploaded keys and whether any is still on its way. */
export const useReferenceImages = (upload: Upload) => {
  const [refs, setRefs] = useState<readonly Ref[]>([]);
  const nextId = useRef(0);
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  const add = (files: readonly File[]) => {
    const room = MAX_REFS - refs.length;
    for (const file of files.slice(0, Math.max(0, room))) {
      nextId.current += 1;
      const id = nextId.current;
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      setRefs((current) => [...current, { id, key: null, preview }]);
      const send = async () => {
        const outcome = await upload(file);
        if (outcome.ok) {
          setRefs((current) =>
            current.map((ref) => (ref.id === id ? { ...ref, key: outcome.value } : ref)),
          );
          return;
        }
        setRefs((current) => current.filter((ref) => ref.id !== id));
        toast.error(outcome.message);
      };
      void send();
    }
  };

  const remove = (id: number) => {
    setRefs((current) => current.filter((ref) => ref.id !== id));
  };

  return {
    add,
    busy: refs.some((ref) => ref.key === null),
    keys: refs.flatMap((ref) => (ref.key === null ? [] : [ref.key])),
    refs,
    remove,
  };
};

type Images = ReturnType<typeof useReferenceImages>;

export const ReferenceImages = ({ images }: { readonly images: Images }) => {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <div className="flex flex-wrap gap-2" data-testid="reference-images">
      {images.refs.map((ref) => (
        <div className="relative size-18 overflow-hidden rounded-lg bg-muted" key={ref.id}>
          <Image alt="" className="object-cover" fill src={ref.preview} unoptimized />
          {ref.key === null && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/60">
              <Spinner />
            </span>
          )}
          <Button
            aria-label="Remove image"
            className="absolute top-1 right-1 rounded-full"
            onClick={() => {
              images.remove(ref.id);
            }}
            size="icon-xs"
            variant="secondary"
          >
            <XIcon />
          </Button>
        </div>
      ))}
      {images.refs.length < MAX_REFS && (
        <Button
          className="size-18 flex-col"
          onClick={() => {
            input.current?.click();
          }}
          variant="outline"
        >
          <ImagePlusIcon />
          Image
        </Button>
      )}
      <input
        accept="image/*"
        className="sr-only"
        data-testid="reference-input"
        multiple
        onChange={(event) => {
          images.add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
        ref={input}
        tabIndex={-1}
        type="file"
      />
    </div>
  );
};
