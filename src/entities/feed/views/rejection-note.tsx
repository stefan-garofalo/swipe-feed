"use client";
// A rejection reason with its state: open until the agent settles it, then settled with the agent's note.
import { Badge } from "@/ui/badge";
import type { Rejection } from "../model/card";

export const RejectionNote = ({ rejection }: { readonly rejection: Rejection | null }) => {
  if (rejection === null) {
    return null;
  }
  const settled = rejection.status === "settled";
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="flex items-start gap-2">
        <Badge
          data-status={rejection.status}
          data-testid="rejection-status"
          variant={settled ? "secondary" : "outline"}
        >
          {rejection.status}
        </Badge>
        <span className="text-foreground">{rejection.reason}</span>
      </span>
      {settled && rejection.settlementNote !== null && rejection.settlementNote !== "" && (
        <span className="text-muted-foreground">{rejection.settlementNote}</span>
      )}
    </div>
  );
};
