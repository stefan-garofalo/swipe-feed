// What a publish run reports, and what the phone asks /api/follow-up to do after a write.

/** How one request's publish attempt ended. */
export type Outcome =
  | "awaiting_owner"
  | "busy"
  | "canceled"
  | "failed"
  | "partial"
  | "posted"
  | "rescheduled"
  | "retry";

/** One request a run handled (GET /api/cron/publish answers these as `ran`). */
export interface Ran {
  readonly id: string;
  readonly outcome: Outcome;
}

/**
 * After-response work for a request the owner just wrote: publish it once its undo hold is over (`publish`, waiting
 * until `runAt`), and relay an edit or batch request to the pipeline webhook (`relay`).
 */
export interface FollowUp {
  readonly publish?: boolean;
  readonly relay?: boolean;
  readonly requestId: string;
  readonly runAt?: string | null;
}
