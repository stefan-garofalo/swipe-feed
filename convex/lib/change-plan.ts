// Regeneration change plans: the agent names keep/edit/rewrite per card part; the server stores a baseline and
// enforces the plan on publish. No LLM here — only decode, compare and refuse.
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { filled, now } from "./db";
import type { Item, Req } from "./db";
import { read, write } from "./effect/services";
import { refuse } from "./errors";
import { finiteOf, isJsonList, isJsonObject, jsonOf, recordOf, textOf, textsOf } from "./json";
import type { Json, JsonObject } from "./json";

export type PlanAction = "keep" | "edit" | "rewrite";

export interface PartPlan {
  readonly action: PlanAction;
  readonly reason: string;
}

export interface ChangePlan {
  readonly alts: readonly PartPlan[];
  readonly aspect: PartPlan;
  readonly caption: PartPlan;
  readonly image: PartPlan;
  readonly kind: PartPlan;
  readonly numbers: PartPlan;
  readonly quote: PartPlan;
  readonly source: PartPlan;
  readonly thumb: PartPlan;
  readonly title: PartPlan;
}

/** Snapshot of the card when the owner asked for regeneration. */
export interface Baseline {
  readonly alts: readonly string[];
  readonly aspect: number | null;
  readonly caption: string;
  readonly kind: string;
  readonly media: string | null;
  readonly numbers: string;
  readonly quote: Json | null;
  readonly source: string;
  readonly thumb: string | null;
  readonly title: string;
}

export interface RevisionSummary {
  readonly changed: readonly string[];
  readonly changedAlts: readonly number[];
  readonly kept: readonly string[];
}

const isPlanAction = (value: string): value is PlanAction =>
  value === "keep" || value === "edit" || value === "rewrite";

const SCALAR_PARTS = [
  "title",
  "caption",
  "image",
  "thumb",
  "source",
  "numbers",
  "quote",
  "kind",
  "aspect",
] as const;

type ScalarPart = (typeof SCALAR_PARTS)[number];

const partPlanOf = (value: Json | undefined, label: string): PartPlan | string => {
  if (!isJsonObject(value)) {
    return `change plan: ${label} must be {action, reason}`;
  }
  const action = textOf(value.action).trim();
  if (!isPlanAction(action)) {
    return `change plan: ${label}.action must be keep, edit or rewrite`;
  }
  const reason = textOf(value.reason).trim().slice(0, 500);
  if (reason === "") {
    return `change plan: ${label}.reason is required`;
  }
  return { action, reason };
};

const scalarPlans = (raw: JsonObject): Record<ScalarPart, PartPlan> | string => {
  const title = partPlanOf(raw.title, "title");
  if (Predicate.isString(title)) {
    return title;
  }
  const caption = partPlanOf(raw.caption, "caption");
  if (Predicate.isString(caption)) {
    return caption;
  }
  const image = partPlanOf(raw.image, "image");
  if (Predicate.isString(image)) {
    return image;
  }
  const thumb = partPlanOf(raw.thumb, "thumb");
  if (Predicate.isString(thumb)) {
    return thumb;
  }
  const source = partPlanOf(raw.source, "source");
  if (Predicate.isString(source)) {
    return source;
  }
  const numbers = partPlanOf(raw.numbers, "numbers");
  if (Predicate.isString(numbers)) {
    return numbers;
  }
  const quote = partPlanOf(raw.quote, "quote");
  if (Predicate.isString(quote)) {
    return quote;
  }
  const kind = partPlanOf(raw.kind, "kind");
  if (Predicate.isString(kind)) {
    return kind;
  }
  const aspect = partPlanOf(raw.aspect, "aspect");
  if (Predicate.isString(aspect)) {
    return aspect;
  }
  return { aspect, caption, image, kind, numbers, quote, source, thumb, title };
};

/** Decode a change plan from agent JSON, or a refusal message. */
export const decodeChangePlan = (value: Json | undefined): ChangePlan | string => {
  if (value === undefined || value === null) {
    return "change plan required";
  }
  if (!isJsonObject(value)) {
    return "change plan must be an object";
  }
  const scalars = scalarPlans(value);
  if (Predicate.isString(scalars)) {
    return scalars;
  }
  if (!isJsonList(value.alts)) {
    return "change plan: alts must be a list";
  }
  const alts: PartPlan[] = [];
  for (let index = 0; index < value.alts.length; index += 1) {
    const part = partPlanOf(value.alts[index], `alts[${index}]`);
    if (Predicate.isString(part)) {
      return part;
    }
    alts.push(part);
  }
  return {
    alts,
    aspect: scalars.aspect,
    caption: scalars.caption,
    image: scalars.image,
    kind: scalars.kind,
    numbers: scalars.numbers,
    quote: scalars.quote,
    source: scalars.source,
    thumb: scalars.thumb,
    title: scalars.title,
  };
};

/** Snapshot stored on the edit request when the owner sends the card back. */
export const baselineOf = (item: Item): Baseline => ({
  alts: item.alts,
  aspect: item.aspect ?? null,
  caption: item.caption,
  kind: item.kind,
  media: item.media ?? null,
  numbers: item.numbers,
  quote: item.quote ?? null,
  source: item.source,
  thumb: item.thumb ?? null,
  title: item.title,
});

const optionalKey = (value: Json | undefined) => {
  const text = textOf(value);
  return text === "" ? null : text;
};

export const decodeBaseline = (value: Json | undefined): Baseline | null => {
  if (!isJsonObject(value)) {
    return null;
  }
  const quoteValue = value.quote;
  let quote: Json | null = null;
  if (quoteValue !== undefined && quoteValue !== null) {
    const decoded = jsonOf(quoteValue);
    quote = decoded === undefined ? null : decoded;
  }
  return {
    alts: textsOf(value.alts),
    aspect: finiteOf(value.aspect),
    caption: textOf(value.caption),
    kind: textOf(value.kind),
    media: optionalKey(value.media),
    numbers: textOf(value.numbers),
    quote,
    source: textOf(value.source),
    thumb: optionalKey(value.thumb),
    title: textOf(value.title),
  };
};

export const planRequiredOf = (payload: JsonObject) => payload.planRequired === true;

const altLabel = (index: number) => `caption ${index + 1}`;

const sameJson = (left: Json | null | undefined, right: Json | null | undefined) =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

interface MediaMark {
  readonly contentType: string;
  readonly etag: string | null;
  readonly size: number | null;
}

const emptyMark: MediaMark = { contentType: "", etag: null, size: null };

const mediaMark = Effect.fn("ChangePlan.mediaMark")(function* (key: string | null) {
  if (!filled(key)) {
    return null;
  }
  const row = yield* read((ctx) =>
    ctx.db
      .query("media")
      .withIndex("byKey", (q) => q.eq("key", key))
      .unique(),
  );
  if (row === null) {
    return emptyMark;
  }
  return {
    contentType: row.contentType,
    etag: row.etag ?? null,
    size: row.size ?? null,
  } satisfies MediaMark;
});

/** True when two media keys point at the same bytes (same key, or same etag; size+type only when both lack etag). */
export const sameMediaContent = Effect.fn("ChangePlan.sameMediaContent")(function* (
  leftKey: string | null,
  rightKey: string | null,
) {
  if (leftKey === rightKey) {
    return true;
  }
  if (!filled(leftKey) || !filled(rightKey)) {
    return false;
  }
  const [left, right] = yield* Effect.all([mediaMark(leftKey), mediaMark(rightKey)], {
    concurrency: "unbounded",
  });
  if (left === null || right === null) {
    return false;
  }
  if (filled(left.etag) && filled(right.etag)) {
    return left.etag === right.etag;
  }
  if (left.size !== null && right.size !== null && left.size === right.size) {
    return left.contentType === right.contentType;
  }
  return false;
});

const isEmptyContent = (value: Json | undefined): boolean =>
  value === null || value === undefined || value === "" || value === false;

/** Absent optional content (no thumb, empty source, null quote, …) — rewrite of nothing stays nothing. */
const isVacuous = (before: Json | undefined, after: Json | undefined) =>
  isEmptyContent(before) && isEmptyContent(after);

const checkAction = (
  label: string,
  plan: PartPlan,
  changed: boolean,
  before: Json | undefined,
  after: Json | undefined,
): string | null => {
  if (plan.action === "keep" && changed) {
    return `change plan violated: ${label} was kept but changed`;
  }
  if ((plan.action === "edit" || plan.action === "rewrite") && !changed) {
    if (isVacuous(before, after)) {
      return null;
    }
    return `change plan violated: ${label} was marked ${plan.action} but did not change`;
  }
  return null;
};

export interface Proposed {
  readonly alts: readonly string[];
  readonly aspect: number | null;
  readonly caption: string;
  readonly kind: string;
  readonly media: string | null;
  readonly numbers: string;
  readonly quote: Json | null;
  readonly source: string;
  readonly thumb: string | null;
  readonly title: string;
}

export interface EnforceOk {
  readonly imageChanged: boolean;
  readonly thumbChanged: boolean;
}

/** Compare the proposed card to the baseline under the plan; fails with a named part when invalid. */
export const enforceChangePlan = Effect.fn("ChangePlan.enforce")(function* (
  plan: ChangePlan,
  baseline: Baseline,
  proposed: Proposed,
) {
  const hasKeepAlt = plan.alts.some((part) => part.action === "keep");
  if (hasKeepAlt) {
    if (plan.alts.length !== baseline.alts.length) {
      return yield* refuse(
        "change plan violated: alts length must match the baseline while any caption is kept",
      );
    }
    if (proposed.alts.length !== baseline.alts.length) {
      return yield* refuse(
        "change plan violated: cannot add or drop captions while any caption is kept",
      );
    }
  } else if (plan.alts.length !== proposed.alts.length) {
    return yield* refuse(
      "change plan violated: alts plan length must match the published captions",
    );
  }

  const imageChanged = !(yield* sameMediaContent(baseline.media, proposed.media));
  const thumbChanged = !(yield* sameMediaContent(baseline.thumb, proposed.thumb));

  const scalarValues: readonly {
    readonly after: Json | undefined;
    readonly before: Json | undefined;
    readonly changed: boolean;
    readonly label: string;
    readonly plan: PartPlan;
  }[] = [
    {
      after: proposed.title,
      before: baseline.title,
      changed: proposed.title !== baseline.title,
      label: "title",
      plan: plan.title,
    },
    {
      after: proposed.caption,
      before: baseline.caption,
      changed: proposed.caption !== baseline.caption,
      label: "caption",
      plan: plan.caption,
    },
    {
      after: proposed.media,
      before: baseline.media,
      changed: imageChanged,
      label: "image",
      plan: plan.image,
    },
    {
      after: proposed.thumb,
      before: baseline.thumb,
      changed: thumbChanged,
      label: "thumb",
      plan: plan.thumb,
    },
    {
      after: proposed.source,
      before: baseline.source,
      changed: proposed.source !== baseline.source,
      label: "source",
      plan: plan.source,
    },
    {
      after: proposed.numbers,
      before: baseline.numbers,
      changed: proposed.numbers !== baseline.numbers,
      label: "numbers",
      plan: plan.numbers,
    },
    {
      after: proposed.quote,
      before: baseline.quote,
      changed: !sameJson(baseline.quote, proposed.quote),
      label: "quote",
      plan: plan.quote,
    },
    {
      after: proposed.kind,
      before: baseline.kind,
      changed: proposed.kind !== baseline.kind,
      label: "kind",
      plan: plan.kind,
    },
    {
      after: proposed.aspect,
      before: baseline.aspect,
      changed: proposed.aspect !== baseline.aspect,
      label: "aspect",
      plan: plan.aspect,
    },
  ];

  for (const check of scalarValues) {
    const error = checkAction(check.label, check.plan, check.changed, check.before, check.after);
    if (error !== null) {
      return yield* refuse(error);
    }
  }

  for (let index = 0; index < plan.alts.length; index += 1) {
    const part = plan.alts[index];
    if (part === undefined) {
      continue;
    }
    const before = baseline.alts[index] ?? "";
    const after = proposed.alts[index] ?? "";
    // A kept caption must stay word-for-word in the same position (moves count as a change).
    const error = checkAction(altLabel(index), part, after !== before, before, after);
    if (error !== null) {
      return yield* refuse(error);
    }
  }
  return { imageChanged, thumbChanged } satisfies EnforceOk;
});

/** Labels for the phone: what the plan said would change vs stay. */
export const revisionSummaryOf = (
  plan: ChangePlan,
  baseline: Baseline,
  proposed: Proposed,
  imageChanged: boolean,
  thumbChanged: boolean,
): RevisionSummary => {
  const changed: string[] = [];
  const kept: string[] = [];
  const push = (label: string, part: PartPlan, didChange: boolean) => {
    if (part.action === "keep") {
      kept.push(label);
    } else if (didChange) {
      changed.push(label);
    }
  };
  push("title", plan.title, proposed.title !== baseline.title);
  push("caption", plan.caption, proposed.caption !== baseline.caption);
  push("image", plan.image, imageChanged);
  push("thumb", plan.thumb, thumbChanged);
  push("source", plan.source, proposed.source !== baseline.source);
  push("numbers", plan.numbers, proposed.numbers !== baseline.numbers);
  push("quote", plan.quote, !sameJson(baseline.quote, proposed.quote));
  push("kind", plan.kind, proposed.kind !== baseline.kind);
  push("aspect", plan.aspect, proposed.aspect !== baseline.aspect);
  const changedAlts: number[] = [];
  for (let index = 0; index < plan.alts.length; index += 1) {
    const part = plan.alts[index];
    if (part === undefined) {
      continue;
    }
    const before = baseline.alts[index] ?? "";
    const after = proposed.alts[index] ?? "";
    const didChange = after !== before;
    push(altLabel(index), part, didChange);
    if (part.action !== "keep" && didChange) {
      changedAlts.push(index);
    }
  }
  return { changed, changedAlts, kept };
};

/** Change plan as JSON for upsert payloads and request storage. */
export const planAsJson = (plan: ChangePlan): JsonObject => ({
  alts: plan.alts.map((part) => ({ action: part.action, reason: part.reason })),
  aspect: { action: plan.aspect.action, reason: plan.aspect.reason },
  caption: { action: plan.caption.action, reason: plan.caption.reason },
  image: { action: plan.image.action, reason: plan.image.reason },
  kind: { action: plan.kind.action, reason: plan.kind.reason },
  numbers: { action: plan.numbers.action, reason: plan.numbers.reason },
  quote: { action: plan.quote.action, reason: plan.quote.reason },
  source: { action: plan.source.action, reason: plan.source.reason },
  thumb: { action: plan.thumb.action, reason: plan.thumb.reason },
  title: { action: plan.title.action, reason: plan.title.reason },
});

/** Persist the accepted plan on the open edit request (payload stays agent-shaped). */
export const storeAcceptedPlan = Effect.fn("ChangePlan.storeAccepted")(function* (
  request: Req,
  plan: ChangePlan,
) {
  const previous = recordOf(jsonOf(request.payload));
  const payload: Record<string, Json> = Object.fromEntries([
    ...Object.entries(previous),
    ["changePlan", planAsJson(plan)],
  ]);
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(request._id, { payload, updatedAt: at }));
});

/** Card view for pending: note + numbered captions + other parts the agent needs to plan. */
export const pendingCardOf = (item: Item | undefined, note: string) => {
  if (item === undefined) {
    return { note, parts: null };
  }
  return {
    note,
    parts: {
      alts: item.alts.map((text, index) => ({ n: index + 1, text })),
      aspect: item.aspect ?? null,
      caption: item.caption,
      image: item.media ?? null,
      kind: item.kind,
      numbers: item.numbers,
      quote: item.quote ?? null,
      source: item.source,
      thumb: item.thumb ?? null,
      title: item.title,
    },
  };
};

const rewrite = (reason: string): PartPlan => ({ action: "rewrite", reason });
const keep = (reason: string): PartPlan => ({ action: "keep", reason });

/** A full-rewrite plan covering every current part (tests and deliberate "all of it is bad"). */
export const fullRewritePlan = (baseline: Baseline, reason = "full rewrite"): ChangePlan => ({
  alts: baseline.alts.map(() => rewrite(reason)),
  aspect: rewrite(reason),
  caption: rewrite(reason),
  image: rewrite(reason),
  kind: rewrite(reason),
  numbers: rewrite(reason),
  quote: rewrite(reason),
  source: rewrite(reason),
  thumb: rewrite(reason),
  title: rewrite(reason),
});

/** Keep-everything plan (agent looked and left the card as-is after claim). */
export const keepAllPlan = (baseline: Baseline, reason = "unchanged after review"): ChangePlan => ({
  alts: baseline.alts.map(() => keep(reason)),
  aspect: keep(reason),
  caption: keep(reason),
  image: keep(reason),
  kind: keep(reason),
  numbers: keep(reason),
  quote: keep(reason),
  source: keep(reason),
  thumb: keep(reason),
  title: keep(reason),
});
