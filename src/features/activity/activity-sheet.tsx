"use client";
// Activity: the posting plan (gap between posts), the accounts, and every request in three tabs — Pending (failed,
// scheduled posts to drag into a new order, waiting), In progress and Done — all live. Every row opens its details.
import { useState } from "react";
import type { ReactNode } from "react";
import { activityTabs, mayBeOnX } from "@/entities/feed";
import type {
  ActivityGroup,
  ActivityRow,
  ActivityTab,
  ActivityTabId,
  RowAction,
} from "@/entities/feed";
import { Panel } from "@/modules/overlay";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Badge } from "@/ui/badge";
import { Empty, EmptyHeader, EmptyTitle } from "@/ui/empty";
import { ItemGroup } from "@/ui/item";
import { Separator } from "@/ui/separator";
import { Skeleton } from "@/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";
import { ActivityRowItem } from "./activity-row";
import { useSortable } from "./use-sortable";

export type QuickAction = Exclude<RowAction, "view" | null>;

interface ActivitySheetProps {
  /** The account rows (push, X, sign out), rendered under the plan. */
  readonly accounts: ReactNode;
  readonly onAction: (row: ActivityRow, action: QuickAction) => void;
  readonly onClose: () => void;
  readonly onOpen: (row: ActivityRow) => void;
  readonly onReorder: (ids: readonly string[]) => void;
  readonly open: boolean;
  /** null while the live list loads; "error" when it could not be read. */
  readonly rows: readonly ActivityRow[] | "error" | null;
  /** The posting-plan row (the spacing stepper). */
  readonly spacing: ReactNode;
  readonly timeZone: string;
}

interface RowHandlers {
  readonly onAction: (row: ActivityRow, action: QuickAction) => void;
  readonly onOpen: (row: ActivityRow) => void;
  readonly timeZone: string;
}

const SortableRows = ({
  group,
  handlers,
  onReorder,
}: {
  readonly group: ActivityGroup;
  readonly handlers: RowHandlers;
  readonly onReorder: (ids: readonly string[]) => void;
}) => {
  const sortable = useSortable(
    group.rows.map((row) => row.id),
    onReorder,
  );
  const byId = new Map(group.rows.map((row) => [row.id, row]));
  return (
    <ItemGroup className="gap-2">
      {sortable.shown.map((id) => {
        const row = byId.get(id);
        if (row === undefined) {
          return null;
        }
        const lifted = sortable.lift?.id === id;
        return (
          <div
            className={
              lifted ? "relative z-10 scale-[1.02] shadow-lg" : "transition-transform duration-150"
            }
            key={id}
            ref={sortable.register(id)}
            style={lifted ? { transform: `translateY(${sortable.lift?.y ?? 0}px)` } : undefined}
          >
            <ActivityRowItem {...handlers} onGrab={sortable.grab(id)} row={row} />
          </div>
        );
      })}
    </ItemGroup>
  );
};

const Group = ({
  group,
  handlers,
  onReorder,
}: {
  readonly group: ActivityGroup;
  readonly handlers: RowHandlers;
  readonly onReorder: (ids: readonly string[]) => void;
}) => (
  <section className="flex flex-col gap-2" data-group={group.name}>
    <h3 className="text-xs font-medium text-muted-foreground">
      {group.sortable ? `${group.name} · drag to reorder` : group.name}
    </h3>
    {group.sortable ? (
      <SortableRows group={group} handlers={handlers} onReorder={onReorder} />
    ) : (
      <ItemGroup className="gap-2">
        {group.rows.map((row) => (
          <ActivityRowItem {...handlers} key={row.id} row={row} />
        ))}
      </ItemGroup>
    )}
  </section>
);

const EMPTY_TEXT = new Map<ActivityTabId, string>([
  ["done", "Nothing done yet"],
  ["pending", "Nothing waiting"],
  ["progress", "Nothing in progress"],
]);

/** The first tab with something in it (Pending when all are empty). */
const firstFilled = (tabs: readonly ActivityTab[]): ActivityTabId =>
  tabs.find((tab) => tab.count > 0)?.id ?? "pending";

const isTabId = (value: string): value is ActivityTabId =>
  value === "done" || value === "pending" || value === "progress";

const Rows = ({
  handlers,
  onReorder,
  rows,
}: {
  readonly handlers: RowHandlers;
  readonly onReorder: (ids: readonly string[]) => void;
  readonly rows: ActivitySheetProps["rows"];
}) => {
  // The owner's pick; until then the first tab with something in it.
  const [picked, setPicked] = useState<ActivityTabId | null>(null);
  if (rows === null) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (rows === "error") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Could not load the requests</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }
  const tabs = activityTabs(rows);
  return (
    <Tabs
      onValueChange={(value) => {
        if (isTabId(value)) {
          setPicked(value);
        }
      }}
      value={picked ?? firstFilled(tabs)}
    >
      <TabsList className="h-10 w-full">
        {tabs.map((tab) => (
          <TabsTrigger data-testid={`activity-tab-${tab.id}`} key={tab.id} value={tab.id}>
            {tab.label}
            <Badge className="tabular-nums" variant="secondary">
              {tab.count}
            </Badge>
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent
          className="flex flex-col gap-4 pt-2"
          data-testid={`activity-panel-${tab.id}`}
          key={tab.id}
          value={tab.id}
        >
          {tab.groups.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{EMPTY_TEXT.get(tab.id)}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            tab.groups.map((group) => (
              <Group group={group} handlers={handlers} key={group.name} onReorder={onReorder} />
            ))
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
};

const RETRY_CHECK = "Retry only if you checked X and the post is not there. Send it again?";

export const ActivitySheet = ({
  accounts,
  onAction,
  onClose,
  onOpen,
  onReorder,
  open,
  rows,
  spacing,
  timeZone,
}: ActivitySheetProps) => {
  // A retry of a post that may already be on X needs an explicit yes.
  const [confirm, setConfirm] = useState<ActivityRow | null>(null);
  const handlers: RowHandlers = {
    onAction: (row, action) => {
      if (action === "retry" && mayBeOnX(row)) {
        setConfirm(row);
        return;
      }
      onAction(row, action);
    },
    onOpen,
    timeZone,
  };
  return (
    <>
      <Panel
        description="Your posting plan, accounts and every request"
        onOpenChange={(next) => {
          if (!next) {
            onClose();
          }
        }}
        open={open}
        size="tall"
        testId="activity-sheet"
        title="Activity"
      >
        <div className="flex flex-col gap-4 pb-4">
          {spacing}
          {accounts}
          <Separator />
          <Rows handlers={handlers} onReorder={onReorder} rows={rows} />
        </div>
      </Panel>
      <AlertDialog
        onOpenChange={(next) => {
          if (!next) {
            setConfirm(null);
          }
        }}
        open={confirm !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send it again?</AlertDialogTitle>
            <AlertDialogDescription>{RETRY_CHECK}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm !== null) {
                  onAction(confirm, "retry");
                }
              }}
            >
              Retry
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
