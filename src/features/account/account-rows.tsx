"use client";
// The accounts in Activity: Web Push on this device (a switch), the X account (connect, reconnect when the token was
// lost or lacks media upload, disconnect after a confirmation), and signing out.
import { LogOutIcon } from "lucide-react";
import { useState } from "react";
import { pushLine, xSummary } from "@/entities/account";
import type { PushState, XState } from "@/entities/account";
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
import { Avatar, AvatarFallback } from "@/ui/avatar";
import { Button } from "@/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/ui/item";
import { Switch } from "@/ui/switch";
import { cn } from "@/ui/utils";

interface AccountRowsProps {
  readonly onConnectX: () => void;
  readonly onDisconnectX: () => void;
  readonly onSignOut: () => void;
  readonly onTogglePush: (on: boolean) => void;
  readonly push: PushState;
  /** A push change is on its way. */
  readonly pushBusy: boolean;
  readonly x: XState;
}

/** The account's initial (no profile picture is stored), or X when none is connected. */
const initialOf = (x: XState) =>
  x.username === null || x.username === "" ? "X" : x.username.slice(0, 1).toUpperCase();

const ACTION_LABELS = new Map([
  ["connect", "Connect"],
  ["disconnect", "Disconnect"],
  ["reconnect", "Reconnect"],
]);

export const AccountRows = ({
  onConnectX,
  onDisconnectX,
  onSignOut,
  onTogglePush,
  push,
  pushBusy,
  x,
}: AccountRowsProps) => {
  const [confirm, setConfirm] = useState(false);
  const summary = xSummary(x);
  const canPush = push.kind === "on" || push.kind === "off";
  return (
    <>
      <ItemGroup className="gap-2">
        <Item data-testid="push-row" size="sm" variant="muted">
          <ItemContent>
            <ItemTitle>Push notifications</ItemTitle>
            <ItemDescription data-testid="push-state">{pushLine(push)}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Switch
              aria-label="Push notifications"
              checked={push.kind === "on"}
              data-testid="push-toggle"
              disabled={!canPush || pushBusy}
              onCheckedChange={onTogglePush}
            />
          </ItemActions>
        </Item>
        <Item data-testid="x-account" size="sm" variant="muted">
          <ItemMedia>
            <Avatar data-testid="x-avatar" size="lg">
              <AvatarFallback>{initialOf(x)}</AvatarFallback>
            </Avatar>
          </ItemMedia>
          <ItemContent>
            <ItemTitle>X account</ItemTitle>
            <ItemDescription className={cn(summary.warn && "text-destructive")} data-testid="x-who">
              {summary.who}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button
              data-testid="x-button"
              disabled={summary.blocked}
              onClick={() => {
                if (summary.action === "disconnect") {
                  setConfirm(true);
                } else {
                  onConnectX();
                }
              }}
              size="sm"
              variant={summary.action === "disconnect" ? "outline" : "default"}
            >
              {ACTION_LABELS.get(summary.action)}
            </Button>
          </ItemActions>
        </Item>
        <Button className="self-start" data-testid="sign-out" onClick={onSignOut} variant="ghost">
          <LogOutIcon data-icon="inline-start" />
          Sign out
        </Button>
      </ItemGroup>
      <AlertDialog onOpenChange={setConfirm} open={confirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect @{x.username ?? "?"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Scheduled posts wait until you connect again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep connected</AlertDialogCancel>
            <AlertDialogAction onClick={onDisconnectX} variant="destructive">
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
