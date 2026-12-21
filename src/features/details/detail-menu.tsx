"use client";
// The details sheet's secondary actions, behind one "more" button: bring the card to the front of the deck, open the
// post on X or copy its link, and cancel a request that has not started.
import { EllipsisIcon, ExternalLinkIcon, LayersIcon, LinkIcon, XCircleIcon } from "lucide-react";
import { toast } from "sonner";
import type { Detail } from "@/entities/feed";
import { copyText } from "@/modules/device";
import { Button } from "@/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/ui/dropdown-menu";
import type { DetailHandlers } from "./detail-actions";

const copyLink = async (url: string) => {
  if (await copyText(url)) {
    toast("Link copied");
  } else {
    toast.error("Could not copy the link");
  }
};

/** The post on X behind the card or thread, if it is up. */
const linkOf = (detail: Detail) => detail.item?.decision?.tweetUrl ?? detail.thread?.url ?? null;

interface DetailMenuProps {
  readonly detail: Detail;
  readonly handlers: DetailHandlers;
}

export const DetailMenu = ({ detail, handlers }: DetailMenuProps) => {
  const { item, request } = detail;
  const link = linkOf(detail);
  const inQueue = item !== null && (item.where === "queue" || item.where === "edit");
  const cancellable = item === null && request?.status === "queued";
  if (!inQueue && link === null && !cancellable) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="More actions"
          className="size-10"
          data-testid="detail-more"
          size="icon"
          variant="ghost"
        >
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {inQueue && (
            <DropdownMenuItem
              data-testid="detail-open-feed"
              onSelect={() => {
                handlers.onOpenInFeed(item);
              }}
            >
              <LayersIcon />
              Open in the feed
            </DropdownMenuItem>
          )}
          {link !== null && (
            <DropdownMenuItem asChild>
              <a href={link} rel="noopener noreferrer" target="_blank">
                <ExternalLinkIcon />
                View on X
              </a>
            </DropdownMenuItem>
          )}
          {link !== null && (
            <DropdownMenuItem
              onSelect={() => {
                void copyLink(link);
              }}
            >
              <LinkIcon />
              Copy link
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        {cancellable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                data-testid="detail-cancel"
                onSelect={() => {
                  handlers.onCancelRequest(request.id);
                }}
                variant="destructive"
              >
                <XCircleIcon />
                Cancel request
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
