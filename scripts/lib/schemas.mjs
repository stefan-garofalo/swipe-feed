// @ts-check
// The JSON the CLIs read: agent API answers, a piece's meta.json and a thread file. Each schema names only the fields
// the CLI uses or prints; a field the app may leave out is optional, so an answer the old CLI took still decodes.
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

const optionalText = Schema.optionalKey(Schema.NullOr(Schema.String));
const optionalNumber = Schema.optionalKey(Schema.NullOr(Schema.Finite));

// ---- meta.json and thread files -------------------------------------------------------------------------------------
// Draft files are written by hand or by an agent. The app converts their values itself (text from a number, a number
// from text), so these schemas take text or a number wherever the old CLI passed the value on as it was.

/**
 * A draft file field the app converts: text or a number. Its message is the problem line printed when it is neither.
 * @param {string} name the field
 * @returns {Schema.optionalKey<Schema.NullOr<Schema.Union<readonly [Schema.String, Schema.Finite]>>>} the field
 */
const draftValue = (name) =>
  Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])).annotate({
      message: `${name} must be text or a number`,
    }),
  );

const ALTS_PROBLEM = "alts must be a list of strings";
const altText = Schema.String.annotate({ message: ALTS_PROBLEM });

/** The post a draft quotes. */
export const MetaQuote = Schema.Struct({
  handle: draftValue("quote.handle"),
  name: draftValue("quote.name"),
  text: draftValue("quote.text"),
  url: draftValue("quote.url"),
});

/** One keep/edit/rewrite decision for a card part. */
export const PartPlan = Schema.Struct({
  action: Schema.Literals(["keep", "edit", "rewrite"]),
  reason: Schema.String,
});

/** Agent change plan on a regeneration publish (`meta.json` `changePlan`). */
export const ChangePlan = Schema.Struct({
  alts: Schema.Array(PartPlan),
  aspect: PartPlan,
  caption: PartPlan,
  image: PartPlan,
  kind: PartPlan,
  numbers: PartPlan,
  quote: PartPlan,
  source: PartPlan,
  thumb: PartPlan,
  title: PartPlan,
});

/** `pieces/<id>/meta.json` (see README "Making a draft"). Each field's message is its problem line. */
export const PieceMeta = Schema.Struct({
  alts: Schema.optionalKey(
    Schema.NullOr(Schema.Array(altText)).annotate({ message: ALTS_PROBLEM }),
  ),
  aspect: draftValue("aspect"),
  batch: draftValue("batch"),
  caption: draftValue("caption"),
  /** Required on publish while a planRequired edit request is open for this piece. */
  changePlan: Schema.optionalKey(ChangePlan),
  created: draftValue("created"),
  kind: draftValue("kind"),
  media: Schema.optionalKey(
    Schema.NullOr(Schema.String).annotate({ message: "media must be a file path" }),
  ),
  num: draftValue("num"),
  numbers: draftValue("numbers"),
  quote: Schema.optionalKey(
    Schema.NullOr(MetaQuote).annotate({ message: "quote must be {url, handle, name, text}" }),
  ),
  source: draftValue("source"),
  title: draftValue("title"),
});

/**
 * @typedef {string | number} DraftValue a draft file value the app converts
 */

/**
 * True for what the old CLI read as "not given": no key, null, "" or 0.
 * @param {DraftValue | null | undefined} value a draft file value
 * @returns {value is null | undefined | "" | 0} whether it is blank
 */
export const isBlank = (value) =>
  value === null || value === undefined || value === "" || value === 0;

const issueLines = SchemaIssue.makeFormatterStandardSchemaV1();

/**
 * The problem lines for a meta.json that does not decode: each field's own message, or `meta.json: <why>` when the
 * file is not an object.
 * @param {Schema.SchemaError} failure the decoding failure
 * @returns {ReadonlyArray<string>} one line per problem
 */
export const metaProblems = (failure) =>
  issueLines(failure.issue).issues.map(({ message, path }) =>
    path === undefined || path.length === 0 ? `meta.json: ${message}` : message,
  );

/** One post of a thread file: a piece number (its media) and the text. */
export const ThreadFilePart = Schema.Struct({ num: draftValue("num"), text: draftValue("text") });

/** The file `feed thread put` sends: `{title, batch, parts: [{num, text}]}`. */
export const ThreadFile = Schema.Struct({
  batch: draftValue("batch"),
  parts: Schema.optionalKey(Schema.NullOr(Schema.Array(ThreadFilePart))),
  title: draftValue("title"),
});

// ---- agent API answers ----------------------------------------------------------------------------------------------

/** An answer the CLI does not read (acks, commits). */
export const Ignored = Schema.Unknown;

/** What the phone sent with an edit or batch request. */
export const RequestPayload = Schema.Struct({
  baseline: Schema.optionalKey(Schema.Json),
  changePlan: Schema.optionalKey(ChangePlan),
  count: Schema.optionalKey(Schema.Json),
  images: Schema.optionalKey(Schema.Array(Schema.String)),
  planRequired: Schema.optionalKey(Schema.Boolean),
  text: optionalText,
  thread: optionalText,
  title: optionalText,
});

/** Numbered caption + other parts on a pending edit (for writing a change plan). */
export const PendingCard = Schema.Struct({
  note: Schema.String,
  parts: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        alts: Schema.Array(Schema.Struct({ n: Schema.Finite, text: Schema.String })),
        aspect: Schema.NullOr(Schema.Finite),
        caption: Schema.String,
        image: Schema.NullOr(Schema.String),
        kind: Schema.String,
        numbers: Schema.String,
        quote: Schema.NullOr(Schema.Json),
        source: Schema.String,
        thumb: Schema.NullOr(Schema.String),
        title: Schema.String,
      }),
    ),
  ),
});

/** One edit or batch request from `GET /api/agent/pending`. */
export const PendingRequest = Schema.Struct({
  card: Schema.optionalKey(PendingCard),
  id: Schema.String,
  images: Schema.optionalKey(Schema.Array(Schema.String)),
  kind: Schema.String,
  num: optionalNumber,
  payload: RequestPayload,
  planRequired: Schema.optionalKey(Schema.Boolean),
  title: optionalText,
});

/** `GET /api/agent/pending` */
export const PendingAnswer = Schema.Struct({ requests: Schema.Array(PendingRequest) });

/** `POST /api/agent/claim` */
export const ClaimAnswer = Schema.Struct({ ok: Schema.Boolean });

/** `GET /api/agent/ledger`: what went out to X, by caption hash. */
export const LedgerAnswer = Schema.Record(Schema.String, Schema.Json);

/** One rejection reason from `GET /api/agent/rejections`, with its card's context. */
export const RejectionRow = Schema.Struct({
  batch: optionalText,
  caption: Schema.optionalKey(Schema.String),
  createdAt: optionalText,
  id: Schema.String,
  itemId: Schema.optionalKey(Schema.String),
  num: optionalNumber,
  reason: Schema.optionalKey(Schema.String),
  settledAt: optionalText,
  settlementNote: optionalText,
  status: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
});

/** `GET /api/agent/rejections` */
export const RejectionsAnswer = Schema.Struct({ rejections: Schema.Array(RejectionRow) });

/** `POST /api/agent/rejections/settle` */
export const SettleAnswer = Schema.Struct({
  alreadySettled: Schema.Finite,
  rejections: Schema.Array(Schema.Json),
  settled: Schema.Finite,
});

/** One post of a drafted thread as the app shows it. */
export const ThreadPart = Schema.Struct({
  num: optionalNumber,
  text: Schema.String,
  url: optionalText,
});

/** `GET /api/agent/thread/<id>` */
export const ThreadAnswer = Schema.Struct({
  thread: Schema.Struct({
    batch: Schema.NullOr(Schema.String),
    parts: Schema.Array(ThreadPart),
    status: Schema.String,
    title: Schema.String,
  }),
});

/** `POST /api/agent/thread` */
export const ThreadPutAnswer = Schema.Struct({
  skipped: Schema.optionalKey(Schema.Array(Schema.Json)),
  thread: Schema.Struct({ parts: Schema.Array(Schema.Unknown) }),
});

/** `GET /api/agent/media-keys` */
export const MediaKeysAnswer = Schema.Struct({ keys: Schema.Array(Schema.String) });

/** `POST /api/agent/media/token`: a Blob client token for one pathname. */
export const UploadTokenAnswer = Schema.Struct({
  access: Schema.Literals(["public", "private"]),
  token: Schema.String,
});

/** `POST /api/agent/items` */
export const ItemsAnswer = Schema.Struct({ added: Schema.Finite, updated: Schema.Finite });
