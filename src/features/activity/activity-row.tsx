"use client";
// One Activity row: what the request is about, its live state, its quick action (stop or undo a post on its way,
// retry a failure, cancel a waiting request) and a menu of the rest (details, the post on X, its link). A tap anywhere
// else opens the card's details.
import {
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  GripVerticalIcon,
  InfoIcon,
  LinkIcon,
  PencilIcon,
  PlusIcon,
  Undo2Icon,
} from "lucide-react";
import Image from "next/image";
import type { Ref } from "react";
import { isLiveEdit, requestStatus, requestTitle, rowAction } from "@/entities/feed";
import type { ActivityRow, RowAction } from "@/entities/feed";
import { toast } from "sonner";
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
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/ui/item";
import { cn } from "@/ui/utils";

const ACTION_LABELS = new Map<RowAction, string>([
  ["cancel", "Cancel"],
  ["retry", "Retry"],
  ["stop", "Stop"],
  ["undo", "Undo"],
]);

const Picture = ({ row }: { readonly row: ActivityRow }) => {
  if (row.thumb !== null) {
    return (
      <ItemMedia variant="image">
        <Image alt="" height={40} src={row.thumb} unoptimized width={40} />
      </ItemMedia>
    );
  }
  let icon = <span className="text-xs">Aa</span>;
  if (row.kind === "batch") {
    icon = <PlusIcon />;
  } else if (row.kind === "edit") {
    icon = <PencilIcon />;
  }
  return (
    <ItemMedia className="size-10 rounded-sm bg-muted text-muted-foreground" variant="icon">
      {icon}
    </ItemMedia>
  );
};

/** A failed post that never reached X can also be taken back to the drafts. */
const undoable = (row: ActivityRow) =>
  row.status === "failed" && row.url === null && (row.kind === "post" || row.kind === "thread");

const copyLink = async (url: string) => {
  if (await copyText(url)) {
    toast("Link copied");
  } else {
    toast.error("Could not copy the link");
  }
};

/** The row's secondary actions: its details, the post on X, its link, and Undo for a failed post. */
const RowMenu = ({
  onAction,
  onOpen,
  row,
}: Pick<ActivityRowProps, "onAction" | "onOpen" | "row">) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        aria-label="More actions"
        className="size-10"
        data-testid="activity-more"
        size="icon"
        variant="ghost"
      >
        <EllipsisVerticalIcon />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuGroup>
        <DropdownMenuItem
          onSelect={() => {
            onOpen(row);
          }}
        >
          <InfoIcon />
          Details
        </DropdownMenuItem>
        {row.url !== null && (
          <DropdownMenuItem asChild>
            <a href={row.url} rel="noopener noreferrer" target="_blank">
              <ExternalLinkIcon />
              View on X
            </a>
          </DropdownMenuItem>
        )}
        {row.url !== null && (
          <DropdownMenuItem
            onSelect={() => {
              if (row.url !== null) {
                void copyLink(row.url);
              }
            }}
          >
            <LinkIcon />
            Copy link
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      {undoable(row) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              onSelect={() => {
                onAction(row, "undo");
              }}
            >
              <Undo2Icon />
              Back to drafts
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      )}
    </DropdownMenuContent>
  </DropdownMenu>
);

export interface ActivityRowProps {
  /** The drag handle's pointer-down (scheduled posts only). */
  readonly onGrab?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  readonly onAction: (row: ActivityRow, action: Exclude<RowAction, "view" | null>) => void;
  readonly onOpen: (row: ActivityRow) => void;
  readonly row: ActivityRow;
  readonly rowRef?: Ref<HTMLDivElement>;
  readonly timeZone: string;
}

export const ActivityRowItem = ({
  onAction,
  onGrab,
  onOpen,
  row,
  rowRef,
  timeZone,
}: ActivityRowProps) => {
  const action = rowAction(row);
  const label = action === null ? undefined : ACTION_LABELS.get(action);
  return (
    <Item
      className="flex-nowrap gap-2 px-2"
      data-kind={row.kind}
      data-request-id={row.id}
      data-status={row.status}
      data-testid="activity-row"
      ref={rowRef}
      size="sm"
      variant="outline"
    >
      {onGrab !== undefined && (
        <Button
          aria-label="Drag to reorder"
          className="h-11 w-6 shrink-0 cursor-grab touch-none text-muted-foreground"
          onPointerDown={onGrab}
          size="icon-sm"
          variant="ghost"
        >
          <GripVerticalIcon />
        </Button>
      )}
      <button
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
        data-testid="activity-open"
        onClick={() => {
          onOpen(row);
        }}
        type="button"
      >
        <Picture row={row} />
        <ItemContent className="min-w-0">
          <ItemTitle className="line-clamp-1 w-full">{requestTitle(row)}</ItemTitle>
          <ItemDescription
            className={cn(
              "line-clamp-2",
              row.status === "failed" && "text-destructive",
              isLiveEdit(row) && "text-foreground motion-safe:animate-pulse",
            )}
          >
            {requestStatus(row, timeZone)}
          </ItemDescription>
        </ItemContent>
      </button>
      <ItemActions>
        {action !== null && action !== "view" && label !== undefined && (
          <Button
            data-testid="activity-action"
            onClick={() => {
              onAction(row, action);
            }}
            size="sm"
            variant={action === "retry" ? "default" : "secondary"}
          >
            {label}
          </Button>
        )}
        <RowMenu onAction={onAction} onOpen={onOpen} row={row} />
      </ItemActions>
    </Item>
  );
};
