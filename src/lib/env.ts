// Every setting the app reads, with its default. See .env.example.
// The leading base-10 integer, read the way parseInt(v, 10) reads it ("15min" is 15, "abc" is nothing).
const LEADING_INT = /^\s*(?<digits>[+-]?\d+)/u;
const int = (v: string | undefined, d: number, min = -Infinity, max = Infinity) => {
  const digits = LEADING_INT.exec(v ?? "")?.groups?.digits;
  const n = digits === undefined ? Number.NaN : Number(digits);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
const hhmm = (v: string | undefined, d: number) => {
  const m = String(v ?? "")
    .trim()
    .match(/^(?<hours>\d{1,2}):(?<minutes>\d{2})$/u);
  if (!m) {
    return d;
  }
  const h = +m[1];
  const mi = +m[2];
  return h <= 24 && mi < 60 && h * 60 + mi <= 1440 ? h * 60 + mi : d;
};

export const env = {
  get appUrl() {
    return (
      process.env.APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : "")
    ).replace(/\/$/u, "");
  },
  get blobAccess(): "public" | "private" {
    return process.env.BLOB_ACCESS === "public" ? "public" : "private";
  },
  get captionMax() {
    return int(process.env.CAPTION_MAX, 280, 1, 25_000);
  },
  /** The Convex deployment the server talks to (Vercel's Convex integration sets NEXT_PUBLIC_CONVEX_URL). */
  get convexUrl() {
    return (process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || "").trim();
  },
  get dryRun() {
    return /^(?:1|true|yes)$/u.test((process.env.X_DRY_RUN || "").toLowerCase());
  },
  /** "Post now" waits this long before it can go out, so Undo is instant. */
  get postNowHoldMs() {
    return int(process.env.POST_NOW_HOLD_SECONDS, 30, 0, 600) * 1000;
  },
  get spacingMin() {
    return int(process.env.MIN_POST_SPACING_MINUTES, 150, 1, 24 * 60);
  },
  get timeZone() {
    return process.env.POST_TIMEZONE || "Europe/Rome";
  },
  get vapidPrivateKey() {
    return (process.env.VAPID_PRIVATE_KEY || "").trim();
  },
  /** Web Push VAPID. All three must be set together; otherwise push is skipped. */
  get vapidPublicKey() {
    return (process.env.VAPID_PUBLIC_KEY || "").trim();
  },
  get vapidSubject() {
    return (process.env.VAPID_SUBJECT || "").trim() || "mailto:owner@localhost";
  },
  get webhookToken() {
    return process.env.PIPELINE_WEBHOOK_TOKEN || "";
  },
  get webhookUrl() {
    return process.env.PIPELINE_WEBHOOK_URL || "";
  },
  get windowEnd() {
    return hhmm(process.env.POST_WINDOW_END, 19 * 60);
  },
  /** Hot hours window in minutes after local midnight: [start, end]. A post may start at end exactly. */
  get windowStart() {
    return hhmm(process.env.POST_WINDOW_START, 15 * 60);
  },
  get xClientId() {
    return process.env.X_CLIENT_ID || "";
  },
  get xClientSecret() {
    return process.env.X_CLIENT_SECRET || "";
  },
  get xHandle() {
    return (process.env.X_HANDLE || "").replace(/^@/u, "");
  },
  /** Must match a callback URL registered on the X app. Default: <this origin>/api/x/callback. */
  get xRedirectUri() {
    return process.env.X_REDIRECT_URI || "";
  },
};
