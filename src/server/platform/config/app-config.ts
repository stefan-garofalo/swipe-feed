// Every setting the Next.js server reads, decoded once through Effect `Config` (see .env.example). Values keep the
// meaning they always had: a malformed number falls back to its default, an empty secret is "not set". Secrets are
// `Redacted` and optional here; the service that needs one fails with `ConfigMissing` (HTTP 503) when it is absent, so a
// missing secret never stops the rest of the app from starting.
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** Hot hours, in minutes after local midnight, and the time zone they are read in. */
export interface PostingWindow {
  readonly end: number;
  readonly start: number;
  readonly timeZone: string;
}

export interface AppSettings {
  readonly agentToken: Option.Option<Redacted.Redacted>;
  /** Public origin of the app: APP_URL, else Vercel's production URL, without a trailing slash. */
  readonly appUrl: string;
  readonly blobAccess: "private" | "public";
  readonly blobToken: Option.Option<Redacted.Redacted>;
  readonly captionMax: number;
  /** The Convex deployment the server talks to (Vercel's Convex integration sets NEXT_PUBLIC_CONVEX_URL). */
  readonly convexUrl: string;
  readonly convexServerSecret: Option.Option<Redacted.Redacted>;
  readonly cronSecret: Option.Option<Redacted.Redacted>;
  readonly dryRun: boolean;
  readonly ownerPasscode: Option.Option<Redacted.Redacted>;
  /** "Post now" waits this long before it can go out, so Undo is instant. */
  readonly postNowHoldMs: number;
  readonly sessionSecret: Option.Option<Redacted.Redacted>;
  /** MIN_POST_SPACING_MINUTES; the Activity sheet can override it. */
  readonly spacingMin: number;
  readonly vapid: Option.Option<{
    readonly privateKey: Redacted.Redacted;
    readonly publicKey: string;
    readonly subject: string;
  }>;
  /** PIPELINE_WEBHOOK_URL / _TOKEN: the optional edit and batch relay. */
  readonly webhookToken: Option.Option<Redacted.Redacted>;
  readonly webhookUrl: string;
  readonly window: PostingWindow;
  readonly xApiBase: Option.Option<string>;
  readonly xClientId: string;
  readonly xClientSecret: Option.Option<Redacted.Redacted>;
  readonly xHandle: string;
  /** Must match a callback URL registered on the X app. Empty: <this origin>/api/x/callback. */
  readonly xRedirectUri: string;
}

// The leading base-10 integer, read the way parseInt(v, 10) reads it ("15min" is 15, "abc" is nothing).
const LEADING_INT = /^\s*(?<digits>[+-]?\d+)/u;
const HHMM = /^(?<hours>\d{1,2}):(?<minutes>\d{2})$/u;

export const leadingInt = (value: string, fallback: number, min: number, max: number) => {
  const digits = LEADING_INT.exec(value)?.groups?.digits;
  const parsed = digits === undefined ? Number.NaN : Number(digits);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

export const minutesOfDay = (value: string, fallback: number) => {
  const match = HHMM.exec(value.trim());
  const hours = Number(match?.groups?.hours ?? Number.NaN);
  const minutes = Number(match?.groups?.minutes ?? Number.NaN);
  if (!(Number.isFinite(hours) && Number.isFinite(minutes))) {
    return fallback;
  }
  return hours <= 24 && minutes < 60 && hours * 60 + minutes <= 1440
    ? hours * 60 + minutes
    : fallback;
};

const text = (name: string) => Config.String(name).pipe(Config.withDefault(""));
const trimmed = (name: string) => text(name).pipe(Config.map((value) => value.trim()));
/** A secret that counts as unset when empty. */
const secret = (name: string) =>
  text(name).pipe(
    Config.map((value) => (value === "" ? Option.none() : Option.some(Redacted.make(value)))),
  );

const settingsConfig = Config.all({
  agentToken: secret("AGENT_TOKEN"),
  appUrl: Config.all({ app: text("APP_URL"), vercel: text("VERCEL_PROJECT_PRODUCTION_URL") }).pipe(
    Config.map(({ app, vercel }) => {
      const origin = app === "" && vercel !== "" ? `https://${vercel}` : app;
      return origin.replace(/\/$/u, "");
    }),
  ),
  blobAccess: text("BLOB_ACCESS").pipe(
    Config.map((value): "private" | "public" => (value === "public" ? "public" : "private")),
  ),
  blobToken: secret("BLOB_READ_WRITE_TOKEN"),
  captionMax: text("CAPTION_MAX").pipe(Config.map((value) => leadingInt(value, 280, 1, 25_000))),
  convexServerSecret: secret("CONVEX_SERVER_SECRET"),
  convexUrl: Config.all({
    next: trimmed("NEXT_PUBLIC_CONVEX_URL"),
    plain: trimmed("CONVEX_URL"),
  }).pipe(Config.map(({ next, plain }) => (plain === "" ? next : plain))),
  cronSecret: secret("CRON_SECRET"),
  dryRun: text("X_DRY_RUN").pipe(
    Config.map((value) => /^(?:1|true|yes)$/u.test(value.toLowerCase())),
  ),
  ownerPasscode: secret("OWNER_PASSCODE"),
  postNowHoldMs: text("POST_NOW_HOLD_SECONDS").pipe(
    Config.map((value) => leadingInt(value, 30, 0, 600) * 1000),
  ),
  sessionSecret: secret("SESSION_SECRET"),
  spacingMin: text("MIN_POST_SPACING_MINUTES").pipe(
    Config.map((value) => leadingInt(value, 150, 1, 24 * 60)),
  ),
  vapid: Config.all({
    privateKey: trimmed("VAPID_PRIVATE_KEY"),
    publicKey: trimmed("VAPID_PUBLIC_KEY"),
    subject: trimmed("VAPID_SUBJECT"),
  }).pipe(
    Config.map(({ privateKey, publicKey, subject }) =>
      privateKey === "" || publicKey === ""
        ? Option.none()
        : Option.some({
            privateKey: Redacted.make(privateKey),
            publicKey,
            subject: subject === "" ? "mailto:owner@localhost" : subject,
          }),
    ),
  ),
  webhookToken: secret("PIPELINE_WEBHOOK_TOKEN"),
  webhookUrl: text("PIPELINE_WEBHOOK_URL"),
  window: Config.all({
    end: text("POST_WINDOW_END").pipe(Config.map((value) => minutesOfDay(value, 19 * 60))),
    start: text("POST_WINDOW_START").pipe(Config.map((value) => minutesOfDay(value, 15 * 60))),
    timeZone: text("POST_TIMEZONE").pipe(
      Config.map((value) => (value === "" ? "Europe/Rome" : value)),
    ),
  }),
  xApiBase: text("X_API_BASE").pipe(
    Config.map((value) => (value === "" ? Option.none() : Option.some(value))),
  ),
  xClientId: text("X_CLIENT_ID"),
  xClientSecret: secret("X_CLIENT_SECRET"),
  xHandle: text("X_HANDLE").pipe(Config.map((value) => value.replace(/^@/u, ""))),
  xRedirectUri: text("X_REDIRECT_URI"),
});

export class AppConfig extends Context.Service<AppConfig, AppSettings>()(
  "swipe-feed/platform/config/AppConfig",
) {
  /** Reads the active ConfigProvider (the process environment unless a test provides another one). */
  static readonly layer = Layer.effect(
    AppConfig,
    Effect.map(settingsConfig, (settings) => AppConfig.of(settings)),
  );

  /** A complete, fixed configuration (tests). */
  static readonly layerOf = (settings: AppSettings) =>
    Layer.succeed(AppConfig, AppConfig.of(settings));
}

/** The settings each Convex call that needs them gets from the Vercel environment (see convex/lib/config.ts). */
export const convexCfg = (settings: AppSettings) => ({
  appUrl: settings.appUrl,
  captionMax: settings.captionMax,
  holdMs: settings.postNowHoldMs,
  spacingDefault: settings.spacingMin,
  timeZone: settings.window.timeZone,
  windowEnd: settings.window.end,
  windowStart: settings.window.start,
});
