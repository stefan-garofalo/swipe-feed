// Every setting the app reads, with its default. See .env.example.
const int = (v: string | undefined, d: number, min = -Infinity, max = Infinity) => {
  const n = parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
const hhmm = (v: string | undefined, d: number) => {
  const m = String(v ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return d;
  const h = +m[1], mi = +m[2];
  return h <= 24 && mi < 60 && h * 60 + mi <= 1440 ? h * 60 + mi : d;
};

export const env = {
  get captionMax() { return int(process.env.CAPTION_MAX, 280, 1, 25000); },
  get timeZone() { return process.env.POST_TIMEZONE || 'Europe/Rome'; },
  /** Hot hours window in minutes after local midnight: [start, end]. A post may start at end exactly. */
  get windowStart() { return hhmm(process.env.POST_WINDOW_START, 15 * 60); },
  get windowEnd() { return hhmm(process.env.POST_WINDOW_END, 19 * 60); },
  get spacingMin() { return int(process.env.MIN_POST_SPACING_MINUTES, 150, 1, 24 * 60); },
  /** "Post now" waits this long before it can go out, so Undo is instant. */
  get postNowHoldMs() { return int(process.env.POST_NOW_HOLD_SECONDS, 30, 0, 600) * 1000; },
  get dryRun() { return /^(1|true|yes)$/i.test(process.env.X_DRY_RUN || ''); },
  get xClientId() { return process.env.X_CLIENT_ID || ''; },
  get xClientSecret() { return process.env.X_CLIENT_SECRET || ''; },
  /** Must match a callback URL registered on the X app. Default: <this origin>/api/x/callback. */
  get xRedirectUri() { return process.env.X_REDIRECT_URI || ''; },
  get xHandle() { return (process.env.X_HANDLE || '').replace(/^@/, ''); },
  get webhookUrl() { return process.env.PIPELINE_WEBHOOK_URL || ''; },
  get webhookToken() { return process.env.PIPELINE_WEBHOOK_TOKEN || ''; },
  get appUrl() { return (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')).replace(/\/$/, ''); },
  get blobAccess(): 'public' | 'private' { return process.env.BLOB_ACCESS === 'public' ? 'public' : 'private'; },
  /** Web Push VAPID. All three must be set together; otherwise push is skipped. */
  get vapidPublicKey() { return (process.env.VAPID_PUBLIC_KEY || '').trim(); },
  get vapidPrivateKey() { return (process.env.VAPID_PRIVATE_KEY || '').trim(); },
  get vapidSubject() { return (process.env.VAPID_SUBJECT || '').trim() || 'mailto:owner@localhost'; },
};
