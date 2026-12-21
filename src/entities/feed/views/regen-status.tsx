"use client";
// The live state of a card that was sent back for regeneration: Sent → In progress → Updated, when it happened, how
// many reference images went with it, and the guidance note (or the agent's failure message).
import { CheckIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatAgo } from "@/modules/time";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Progress } from "@/ui/progress";
import { cn } from "@/ui/utils";
import { REGEN_STEPS, regenStage } from "../model/card";
import type { Regen } from "../model/card";

interface RegenStatusProps {
  /** Buttons for the full card (change guidance, cancel); the compact tile leaves them out. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly regen: Regen;
}

const StageIcon = ({ status }: { readonly status: string }) => {
  if (status === "failed") {
    return <TriangleAlertIcon />;
  }
  if (status === "done") {
    return <CheckIcon />;
  }
  return <LoaderCircleIcon className="motion-safe:animate-spin" />;
};

export const RegenSteps = ({ step }: { readonly step: number }) => (
  <div className="flex flex-col gap-1.5" data-step={step}>
    <Progress aria-label="Regeneration progress" value={(step / REGEN_STEPS.length) * 100} />
    <ol aria-hidden="true" className="flex justify-between text-xs text-muted-foreground">
      {REGEN_STEPS.map((name, index) => (
        <li className={cn(index < step && "text-foreground")} data-done={index < step} key={name}>
          {name}
        </li>
      ))}
    </ol>
  </div>
);

export const RegenStatus = ({ actions, className, regen }: RegenStatusProps) => {
  const stage = regenStage(regen);
  const failed = regen.status === "failed";
  const images = regen.images > 0 ? ` · ${regen.images} image${regen.images > 1 ? "s" : ""}` : "";
  const note = failed ? (regen.result ?? "Your agent reported a failure") : regen.note;
  return (
    // The status updates live while the agent works: announce it politely, not as an alert.
    <output
      className={cn("block", className)}
      data-status={regen.status}
      data-testid="regen-status"
    >
      <Alert className="gap-2" variant={failed ? "destructive" : "default"}>
        <StageIcon status={regen.status} />
        <AlertTitle>{stage.label}</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <span className="text-xs">
            {formatAgo(regen.claimedAt ?? regen.at)}
            {images}
          </span>
          {note !== "" && <span className="line-clamp-3 text-foreground">{note}</span>}
          {stage.step > 0 && <RegenSteps step={stage.step} />}
          {actions !== undefined && <span className="flex flex-wrap gap-2 pt-1">{actions}</span>}
        </AlertDescription>
      </Alert>
    </output>
  );
};
