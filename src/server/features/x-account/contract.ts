// The connected X account: what GET /api/x/status (and POST /api/x/disconnect, under `x`) answer.

export interface XStatus {
  readonly canRefresh: boolean;
  /** The token has the `media` (or legacy `media.write`) scope uploads need. */
  readonly canUploadMedia: boolean;
  /** X_CLIENT_ID and X_CLIENT_SECRET are set. */
  readonly configured: boolean;
  readonly connected: boolean;
  readonly dryRun: boolean;
  /** When the stored access token expires (ISO), or null when nothing is stored. */
  readonly expiresAt: string | null;
  /** Why X refused the refresh token; set until the owner connects again. */
  readonly needsReconnect: string | null;
  readonly scopes: readonly string[];
  readonly username: string | null;
}
