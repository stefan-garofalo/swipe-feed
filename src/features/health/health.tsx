"use client";
// Is everything that should run actually running? Warnings appear only when something waits on a part that has not
// checked in: posts due while the publisher is silent, posts waiting for an X connection, X without media upload, edit
// and batch requests waiting for a silent agent. The top bar shows dry-run mode, the live connection and the agent.
import { BotIcon, CloudOffIcon, FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import type { XState } from "@/entities/account";
import type { FeedStatus } from "@/entities/feed";
import { formatAgo } from "@/modules/time";
import { Alert, AlertDescription } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import { cn } from "@/ui/utils";

const lateBy = (iso: string | null | undefined, minutes: number) =>
  iso !== null && iso !== undefined && Date.now() - new Date(iso).getTime() > minutes * 60_000;

interface HealthInput {
  readonly status: FeedStatus;
  /** The pipeline webhook carries requests to the agent without it checking in. */
  readonly webhook: boolean;
  readonly x: XState;
}

export const healthWarnings = ({ status, webhook, x }: HealthInput) => {
  const warnings: string[] = [];
  const publisher = status.publisher?.at ?? null;
  if (lateBy(status.dueSince, 20) && (status.publisher === null || lateBy(publisher, 20))) {
    warnings.push(
      `Posts are waiting: the publisher last ran ${status.publisher === null ? "never" : formatAgo(publisher)}. Check the cron job and CRON_SECRET.`,
    );
  }
  if (!x.dryRun && !x.connected && status.dueSince !== null) {
    warnings.push(
      x.needsReconnect === null
        ? "Posts are waiting: connect your X account. Tap Connect X."
        : "Posts are waiting: X needs reconnecting. Tap Reconnect X.",
    );
  }
  if (x.connected && !x.canUploadMedia) {
    warnings.push(
      "X is connected without media upload access. Tap Reconnect X so card images can attach.",
    );
  }
  const agent = status.agent?.at ?? null;
  if (lateBy(status.waitingSince, 10) && !webhook && (status.agent === null || lateBy(agent, 10))) {
    warnings.push(
      status.agent === null
        ? "Your agent has not checked in yet. Edit and batch requests wait for it."
        : `Your agent last checked in ${formatAgo(agent)}. Edit and batch requests wait until it's back.`,
    );
  }
  return warnings;
};

export const HealthBanner = (input: HealthInput) => {
  const warnings = healthWarnings(input);
  if (warnings.length === 0) {
    return null;
  }
  return (
    <Alert className="mx-2 mb-2 w-auto" data-testid="health-warning" variant="destructive">
      <TriangleAlertIcon />
      <AlertDescription>{warnings.join(" ")}</AlertDescription>
    </Alert>
  );
};

interface HealthBadgesProps {
  readonly agentAt: string | null;
  readonly dryRun: boolean;
  readonly online: boolean;
}

/** Dry run, offline, and when the agent last checked in. */
export const HealthBadges = ({ agentAt, dryRun, online }: HealthBadgesProps) => {
  const agentFresh = agentAt !== null && !lateBy(agentAt, 10);
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {dryRun && (
        <Badge aria-label="Dry run: nothing is sent to X" data-testid="dry-run" variant="outline">
          <FlaskConicalIcon data-icon="inline-start" />
          {/* A phone's top bar keeps every badge whole: the label shows from 420px up, the icon always. */}
          <span className="max-[419px]:sr-only">Dry run</span>
        </Badge>
      )}
      {!online && (
        <Badge data-testid="offline" variant="destructive">
          <CloudOffIcon data-icon="inline-start" />
          Offline
        </Badge>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            aria-label={
              agentAt === null ? "Agent never checked in" : `Agent checked in ${formatAgo(agentAt)}`
            }
            className={cn(!agentFresh && "opacity-60")}
            data-fresh={agentFresh}
            data-testid="agent-heartbeat"
            tabIndex={0}
            variant={agentFresh ? "secondary" : "ghost"}
          >
            <BotIcon />
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          {agentAt === null
            ? "Your agent has not checked in yet"
            : `Agent checked in ${formatAgo(agentAt)}`}
        </TooltipContent>
      </Tooltip>
    </span>
  );
};
