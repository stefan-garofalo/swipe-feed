// Web Push for the owner: what a notification says, and how a send went.

export interface PushPayload {
  readonly body: string;
  readonly title: string;
  /** Where tapping the notification opens the app (default "/"). */
  readonly url?: string;
}

export interface PushResult {
  /** Subscriptions the push service said are gone (404/410), now deleted. */
  readonly removed: number;
  readonly sent: number;
  /** VAPID is not configured (or the send could not run at all): nothing was attempted. */
  readonly skipped: boolean;
}
