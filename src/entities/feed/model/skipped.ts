// One page of skipped cards from GET /api/skipped. HTTP answers are untyped, so the page is decoded here, with the
// tolerant defaults the app has always used; a decoded card is a Card (the compiler checks it below).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Card } from "./card";

const orDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefault(Effect.succeed(value)));

const Text = orDefault(Schema.String, "");
const MaybeText = orDefault(Schema.NullOr(Schema.String), null);
const MaybeNumber = orDefault(Schema.NullOr(Schema.Finite), null);
const Texts = Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([])));

const QuoteSchema = Schema.Struct({ handle: Text, name: Text, text: Text, url: Text });

const RejectionSchema = Schema.Struct({
  createdAt: MaybeText,
  id: Schema.String,
  itemId: Text,
  reason: Text,
  settledAt: MaybeText,
  settlementNote: MaybeText,
  status: Schema.Literals(["open", "settled"]),
  updatedAt: MaybeText,
});

const SkippedCardSchema = Schema.Struct({
  alts: Texts,
  aspect: MaybeNumber,
  batch: MaybeText,
  caption: Text,
  created: MaybeText,
  deferred: MaybeText,
  edited: orDefault(Schema.Boolean, false),
  id: Schema.String,
  imported: orDefault(Schema.Boolean, false),
  inThread: MaybeText,
  kind: orDefault(Schema.String, "text"),
  media: MaybeText,
  num: MaybeNumber,
  numbers: Text,
  parts: Schema.Array(Schema.Never).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  quote: orDefault(Schema.NullOr(QuoteSchema), null),
  regen: Schema.Null.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  rejection: orDefault(Schema.NullOr(RejectionSchema), null),
  revision: orDefault(
    Schema.NullOr(
      Schema.Struct({
        changed: Schema.Array(Schema.String),
        changedAlts: Schema.Array(Schema.Finite),
        kept: Schema.Array(Schema.String),
      }),
    ),
    null,
  ),
  skippedAt: MaybeText,
  source: Text,
  status: Text,
  thread: orDefault(Schema.Boolean, false),
  threadId: Text,
  thumb: MaybeText,
  title: Text,
  url: MaybeText,
  version: orDefault(Schema.Finite, 0),
});

export const SkippedPageSchema = Schema.Struct({
  items: Schema.Array(Schema.Json).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  total: orDefault(Schema.Finite, 0),
});

const decodeCard = Schema.decodeUnknownOption(SkippedCardSchema);

/** The page's cards; an entry that is not a card (no id) is left out. */
export const skippedCards = (items: readonly Schema.Json[]): Card[] =>
  items.flatMap((entry) => {
    const card = decodeCard(entry);
    return card._tag === "Some" ? [card.value] : [];
  });
