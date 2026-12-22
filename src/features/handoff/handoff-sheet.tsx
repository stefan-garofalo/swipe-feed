"use client";
// Quote-post hand-off: media, caption, quote preview, share to X, mark posted, drop quote, or cancel.
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { quoteUrl } from "@convex/lib/text";
import type { Detail, DetailItem } from "@/entities/feed";
import {
  attachedCaption,
  CardMedia,
  detailMedia,
  hasQuotePayload,
  quoteHref,
} from "@/entities/feed";
import { copyText } from "@/modules/device";
import { Panel } from "@/modules/overlay";
import { Button } from "@/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/ui/field";
import { Input } from "@/ui/input";
import { Spinner } from "@/ui/spinner";
import {
  intentPostHref,
  loadShareFile,
  needsShareImage,
  sharePrepared,
  shareTextOf,
} from "./share";

export interface HandoffSheetProps {
  readonly detail: Detail | "error" | null;
  readonly onCancel: (requestId: string) => void;
  readonly onClose: () => void;
  readonly onDropQuote: (requestId: string) => void;
  readonly onMarkPosted: (requestId: string, tweetUrl: string | undefined) => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly open: boolean;
}

const quotePreviewOf = (item: DetailItem | null, link: string) => {
  if (item === null || link === "") {
    return null;
  }
  const known = item.quote;
  if (known === null || (!link.startsWith(known.url) && quoteHref(item) !== link)) {
    return (
      <p className="text-sm text-muted-foreground">
        <a href={link} rel="noopener noreferrer" target="_blank">
          {link}
        </a>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
      <span>
        <b>{known.name}</b> <span className="text-muted-foreground">@{known.handle}</span>
      </span>
      <p className="line-clamp-4 text-muted-foreground">{known.text}</p>
      <Button asChild className="self-start" size="sm" variant="link">
        <a href={link} rel="noopener noreferrer" target="_blank">
          Open on X
          <ExternalLinkIcon data-icon="inline-end" />
        </a>
      </Button>
    </div>
  );
};

const copyLabel = async (label: string, value: string) => {
  if (value === "") {
    return;
  }
  if (await copyText(value)) {
    toast(`Copied ${label}`);
  } else {
    toast.error("Could not copy");
  }
};

type ImagePrep =
  | { readonly status: "failed" }
  | { readonly file: File; readonly href: string; readonly status: "ready" }
  | { readonly status: "idle" }
  | { readonly status: "loading" };

const useShareImage = (item: DetailItem | null): ImagePrep => {
  const [prep, setPrep] = useState<ImagePrep>(() =>
    needsShareImage(item) ? { status: "loading" } : { status: "idle" },
  );

  useEffect(() => {
    let cancelled = false;
    let href: string | null = null;
    if (needsShareImage(item) && item !== null) {
      const load = async () => {
        const file = await loadShareFile(item);
        if (cancelled) {
          return;
        }
        if (file === null) {
          setPrep({ status: "failed" });
          return;
        }
        href = URL.createObjectURL(file);
        setPrep({ file, href, status: "ready" });
      };
      void load();
    }
    return () => {
      cancelled = true;
      if (href !== null) {
        URL.revokeObjectURL(href);
      }
    };
  }, [item]);

  return prep;
};

const shareLabel = (prep: ImagePrep): string => {
  if (prep.status === "loading") {
    return "Preparing image…";
  }
  if (prep.status === "failed") {
    return "Image not ready";
  }
  return "Post in X";
};

/** After share settles. Abort and success do nothing; other outcomes point at the intent link. */
const reportShare = async (pending: Promise<"aborted" | "failed" | "shared" | "unavailable">) => {
  const outcome = await pending;
  if (outcome === "shared" || outcome === "aborted") {
    return;
  }
  toast("Share did not finish. Open the composer link, or save the image.");
};

const HandoffBody = ({
  caption,
  item,
  onCancel,
  onDropQuote,
  onMarkPosted,
  quoteLink,
  requestId,
}: {
  readonly caption: string;
  readonly item: DetailItem | null;
  readonly onCancel: (requestId: string) => void;
  readonly onDropQuote: (requestId: string) => void;
  readonly onMarkPosted: (requestId: string, tweetUrl: string | undefined) => void;
  readonly quoteLink: string;
  readonly requestId: string;
}) => {
  const [tweetInput, setTweetInput] = useState("");
  const [markOpen, setMarkOpen] = useState(false);
  const [busy, setBusy] = useState<"drop" | "mark" | null>(null);
  const prep = useShareImage(item);
  const tweetTrim = tweetInput.trim();
  const tweetOk = tweetTrim === "" || quoteUrl(tweetTrim) !== null;
  const intentHref = intentPostHref(caption, quoteLink);
  const imagePending = prep.status === "loading" || prep.status === "failed";
  const shareFile = prep.status === "ready" ? prep.file : null;

  const onShareTap = () => {
    if (imagePending) {
      return;
    }
    // sharePrepared calls navigator.share before its first await.
    void reportShare(
      sharePrepared(navigator, {
        file: shareFile,
        text: shareTextOf(caption, quoteLink),
      }),
    );
  };

  return (
    <FieldGroup className="gap-4">
      {item !== null && detailMedia(item) !== null && (
        <div className="mx-auto w-full max-w-md overflow-hidden rounded-xl bg-black">
          <CardMedia
            controls={item.kind === "video"}
            fallback={item.title}
            source={{
              aspect: item.aspect,
              kind: item.kind,
              media: detailMedia(item),
              thumb: item.thumb,
            }}
          />
        </div>
      )}
      {caption !== "" && (
        <p className="text-base whitespace-pre-wrap" data-testid="handoff-caption">
          {caption}
        </p>
      )}
      {quoteLink !== "" && (
        <Field>
          <FieldLabel>Quoted post</FieldLabel>
          {quotePreviewOf(item, quoteLink)}
        </Field>
      )}
      <div className="flex flex-col gap-2">
        <Button
          className="h-12"
          data-testid="handoff-share"
          disabled={busy !== null || imagePending}
          onClick={onShareTap}
          size="lg"
        >
          {prep.status === "loading" && <Spinner data-icon="inline-start" />}
          {shareLabel(prep)}
        </Button>
        <Button asChild className="h-11" variant="secondary">
          <a
            data-testid="handoff-intent"
            href={intentHref}
            rel="noopener noreferrer"
            target="_blank"
          >
            Open composer in X
            <ExternalLinkIcon data-icon="inline-end" />
          </a>
        </Button>
        {prep.status === "ready" && (
          <Button asChild className="h-11" variant="outline">
            <a data-testid="handoff-save-image" download={prep.file.name} href={prep.href}>
              Save image
            </a>
          </Button>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={caption === ""}
            onClick={() => {
              void copyLabel("caption", caption);
            }}
            size="sm"
            variant="secondary"
          >
            Copy caption
          </Button>
          <Button
            disabled={quoteLink === ""}
            onClick={() => {
              void copyLabel("quote link", quoteLink);
            }}
            size="sm"
            variant="secondary"
          >
            Copy quote link
          </Button>
        </div>
      </div>
      {markOpen ? (
        <Field data-invalid={!tweetOk}>
          <FieldLabel htmlFor="handoff-tweet-url">
            Link to your post on X (optional; any x.com/…/status/…)
          </FieldLabel>
          <Input
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            data-testid="handoff-tweet-url"
            id="handoff-tweet-url"
            inputMode="url"
            onChange={(event) => {
              setTweetInput(event.target.value);
            }}
            placeholder="https://x.com/you/status/…"
            spellCheck={false}
            type="url"
            value={tweetInput}
          />
          {!tweetOk && <FieldError>The link must be an X post link</FieldError>}
          <Button
            className="mt-2 h-11"
            data-testid="handoff-mark-posted"
            disabled={!tweetOk || busy !== null}
            onClick={() => {
              setBusy("mark");
              onMarkPosted(requestId, tweetTrim === "" ? undefined : tweetTrim);
              setBusy(null);
            }}
          >
            {busy === "mark" && <Spinner data-icon="inline-start" />}
            Mark as posted
          </Button>
        </Field>
      ) : (
        <Button
          className="h-11"
          onClick={() => {
            setMarkOpen(true);
          }}
          variant="outline"
        >
          Mark as posted…
        </Button>
      )}
      <Button
        className="h-11"
        data-testid="handoff-drop-quote"
        disabled={busy !== null}
        onClick={() => {
          setBusy("drop");
          onDropQuote(requestId);
        }}
        variant="secondary"
      >
        {busy === "drop" && <Spinner data-icon="inline-start" />}
        Drop quote and post automatically
      </Button>
      <Button
        className="h-11"
        data-testid="handoff-cancel"
        disabled={busy !== null}
        onClick={() => {
          onCancel(requestId);
        }}
        variant="destructive"
      >
        Cancel and back to drafts
      </Button>
    </FieldGroup>
  );
};

export const HandoffSheet = ({
  detail,
  onCancel,
  onClose,
  onDropQuote,
  onMarkPosted,
  open,
}: HandoffSheetProps) => {
  const ready = useMemo(() => {
    if (!open || detail === null || detail === "error") {
      return null;
    }
    const { request, item } = detail;
    if (request === null || request.kind !== "post" || !hasQuotePayload(request.payload)) {
      return null;
    }
    const caption =
      (item === null ? request.payload.caption : attachedCaption(item)).trim() ||
      request.payload.caption.trim();
    const quoteLink = quoteUrl(request.payload.quoteUrl) ?? request.payload.quoteUrl.trim();
    return { caption, item, quoteLink, requestId: request.id };
  }, [detail, open]);

  return (
    <Panel
      description="Post the quote in X, then mark it posted here"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open && ready !== null}
      size="tall"
      testId="handoff-sheet"
      title="Quote post in X"
    >
      {ready === null ? null : (
        <HandoffBody
          caption={ready.caption}
          item={ready.item}
          key={ready.requestId}
          onCancel={onCancel}
          onDropQuote={onDropQuote}
          onMarkPosted={onMarkPosted}
          quoteLink={ready.quoteLink}
          requestId={ready.requestId}
        />
      )}
    </Panel>
  );
};
