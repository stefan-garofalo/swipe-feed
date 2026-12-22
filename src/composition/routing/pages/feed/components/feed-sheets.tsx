"use client";
// Every sheet of the feed, each open only for the sheet state that names it: post, regenerate, batch, thread editor,
// make a thread, skipped, Activity (with the plan and the accounts) and the details sheet.
import { toast } from "sonner";
import { disconnectX } from "@/entities/account/remote";
import type { Card, Rejection } from "@/entities/feed";
import { loadSkipped } from "@/entities/feed/remote";
import { uploadReference } from "@/entities/media/remote";
import { signOut } from "@/entities/session/remote";
import { windowText } from "@/entities/settings";
import { AccountRows } from "@/features/account";
import { ActivitySheet, SpacingControl } from "@/features/activity";
import { BatchSheet, RegenerateSheet } from "@/features/compose";
import type { BatchInput } from "@/features/compose";
import { DetailSheet } from "@/features/details";
import { HandoffSheet } from "@/features/handoff";
import { PostSheet } from "@/features/post";
import { SkippedSheet } from "@/features/skipped";
import { MakeThreadSheet, ThreadSheet } from "@/features/threads";
import { replyOf } from "../hooks/feed-controls";
import type { FeedPage } from "../hooks/use-feed-page";

const handleDisconnect = async () => {
  const outcome = await disconnectX();
  if (outcome.ok) {
    toast("X disconnected");
  } else {
    toast.error(outcome.message);
  }
};

const handleSignOut = () => {
  void signOut();
};

const Accounts = ({ page }: { readonly page: FeedPage }) => (
  <AccountRows
    onConnectX={page.handleConnectX}
    onDisconnectX={() => {
      void handleDisconnect();
    }}
    onSignOut={handleSignOut}
    onTogglePush={(on) => {
      void page.push.toggle(on);
    }}
    push={page.push.push}
    pushBusy={page.push.busy}
    x={page.x}
  />
);

export const FeedSheets = ({ page }: { readonly page: FeedPage }) => {
  const { deck, rows, server, sheet, threads, writes } = page;
  const { settings } = server;
  const { timeZone } = settings.schedule;
  const handleUpload = (file: File) => uploadReference(file, settings.blobAccess);
  const handleBatch = async (input: BatchInput) => {
    if (replyOf(await writes.batch(input)) === null) {
      return false;
    }
    page.handleClose();
    toast("Batch requested");
    return true;
  };
  const handleRestore = async (card: Card) => {
    if (replyOf(await writes.restore(card.id)) === null) {
      return false;
    }
    page.setFrontId(card.id);
    toast(`#${card.num ?? ""} is back in the feed`);
    return true;
  };
  const handleSaveReason = async (card: Card, reason: string): Promise<Rejection | null> => {
    const reply = replyOf(await writes.saveReason(card.id, reason));
    if (reply === null) {
      return null;
    }
    toast("Reason saved · open until your agent settles it");
    return reply.rejection;
  };
  return (
    <>
      <PostSheet
        captionMax={settings.captionMax}
        loadSlot={server.loadSlot}
        onClose={page.handleClose}
        onSubmit={deck.handleSubmitPost}
        request={sheet.kind === "post" ? sheet : null}
        schedule={settings.schedule}
      />
      <RegenerateSheet
        onClose={page.handleClose}
        onSubmit={deck.handleSubmitRegenerate}
        request={sheet.kind === "regenerate" ? sheet : null}
        upload={handleUpload}
      />
      <BatchSheet
        onClose={page.handleClose}
        onSubmit={handleBatch}
        openKey={sheet.kind === "batch" ? sheet.key : null}
        upload={handleUpload}
      />
      <ThreadSheet
        captionMax={settings.captionMax}
        cards={page.cards}
        loadSlot={server.loadSlot}
        onAskAgent={threads.handleAskAgent}
        onClose={page.handleClose}
        onPost={threads.handlePost}
        onSave={threads.handleSave}
        onSplit={threads.handleSplit}
        request={sheet.kind === "thread" ? sheet : null}
        schedule={settings.schedule}
      />
      <MakeThreadSheet
        cards={page.cards}
        onClose={page.handleClose}
        onMake={threads.handleMake}
        request={sheet.kind === "make-thread" ? sheet : null}
      />
      <SkippedSheet
        load={loadSkipped}
        onClose={page.handleClose}
        onRestore={handleRestore}
        onSaveReason={handleSaveReason}
        openKey={sheet.kind === "skipped" ? sheet.key : null}
      />
      <ActivitySheet
        accounts={<Accounts page={page} />}
        onAction={rows.handleAction}
        onClose={page.handleClose}
        onOpen={rows.handleOpen}
        onReorder={rows.handleReorder}
        open={sheet.kind === "activity"}
        rows={page.activityRows}
        spacing={
          <SpacingControl
            onSave={server.handleSaveSpacing}
            spacingMin={settings.schedule.spacingMin}
            windowLine={`Schedule picks hot hours, ${windowText(settings.schedule)}`}
          />
        }
        timeZone={timeZone}
      />
      <DetailSheet
        detail={page.detail}
        handlers={rows.detail}
        onClose={page.handleClose}
        open={sheet.kind === "detail"}
        timeZone={timeZone}
      />
      <HandoffSheet
        detail={page.detail}
        onCancel={(requestId) => {
          const run = async () => {
            if (replyOf(await writes.requestAction("cancel", requestId)) !== null) {
              page.handleClose();
              toast("Canceled. Back in your drafts");
            }
          };
          void run();
        }}
        onClose={page.handleClose}
        onDropQuote={(requestId) => {
          const run = async () => {
            if (replyOf(await writes.requestAction("drop_quote", requestId)) !== null) {
              page.handleClose();
              toast("Quote dropped · posting without it");
            }
          };
          void run();
        }}
        onMarkPosted={(requestId, tweetUrl) => {
          const run = async () => {
            if (replyOf(await writes.requestAction("mark_posted", requestId, tweetUrl)) !== null) {
              page.handleClose();
              toast("Marked as posted");
            }
          };
          void run();
        }}
        open={sheet.kind === "handoff"}
      />
    </>
  );
};
