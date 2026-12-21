// HTML for the swipe card, the grid tile and the thread card, including the live regeneration state.
import { quoteUrl } from "@/lib/x/text";
import { ago, esc } from "./dom";
import type { Card, Part, Regen } from "./types";

type Media = Pick<Card, "kind" | "media" | "thumb"> | Part;

const mediaHtml = (media: Media, preload = "metadata") =>
  media.kind === "video"
    ? `<video src="${esc(media.media)}" poster="${esc(media.thumb ?? "")}" muted loop playsinline preload="${preload}"></video>`
    : `<img src="${esc(media.media)}" alt="" decoding="async">`;

/** The picture is scaled to fit the card, so a blurred copy fills the letterbox instead of a flat black band. */
const backdrop = (media: Media) => {
  const source = media.kind === "video" ? media.thumb : media.media;
  return source ? `<img class="bd" src="${esc(source)}" alt="" aria-hidden="true">` : "";
};

interface RegenState {
  label: string;
  step: number;
}

const REGEN_STATES = new Map<string, RegenState>([
  ["canceled", { label: "Regeneration canceled", step: 0 }],
  ["claimed", { label: "In progress", step: 2 }],
  ["done", { label: "Revision ready, landing now", step: 3 }],
  ["failed", { label: "Regeneration failed", step: 0 }],
  ["queued", { label: "Sent to your agent", step: 1 }],
  ["sent", { label: "Sent to your agent", step: 1 }],
  ["working", { label: "Regenerating…", step: 2 }],
]);

export const regenState = (regen: Regen): RegenState =>
  REGEN_STATES.get(regen.status) ?? { label: regen.status, step: 1 };

const STEP_NAMES = ["Sent", "In progress", "Revised"];

const steps = (step: number) =>
  `<div class="steps" aria-hidden="true">${STEP_NAMES.map(
    (name, index) => `<span class="${index < step ? "on" : ""}"><b></b>${name}</span>`,
  ).join("")}</div>`;

/** The banner on a card that was sent back: status, when, the guidance note and what you can do about it. */
export const regenBlock = (card: Card, compact = false) => {
  const { regen } = card;
  if (!regen) {
    return "";
  }
  const state = regenState(regen);
  const failed =
    regen.status === "failed"
      ? `<p class="note">${esc(regen.result ?? "Your agent reported a failure")}</p>`
      : "";
  const note =
    regen.note && regen.status !== "failed" ? `<p class="note">${esc(regen.note)}</p>` : "";
  const images = regen.images ? ` · ${regen.images} image${regen.images > 1 ? "s" : ""}` : "";
  const actions = compact
    ? ""
    : `<div class="rgacts"><button type="button" data-rg="guide">${regen.status === "failed" ? "Try again" : "Change guidance"}</button><button type="button" data-rg="cancel">Cancel regeneration</button></div>`;
  return `<div class="regen" data-s="${esc(regen.status)}" role="status">
    <div class="st"><i></i>${esc(state.label)}<span>${esc(ago(regen.claimedAt ?? regen.at))}${images}</span></div>
    ${failed || note}${state.step ? steps(state.step) : ""}${actions}</div>`;
};

export const regenChip = (card: Card) =>
  card.regen
    ? `<div class="rgchip" data-s="${esc(card.regen.status)}"><i></i>${card.regen.status === "failed" ? "Regeneration failed" : "Out for regeneration"}</div>`
    : "";

const safeQuoteHref = (card: Card) => (card.quote ? quoteUrl(card.quote.url) : null);

/** When a quote URL is valid, the tag opens the quoted post on X. */
export const quoteTag = (card: Card) => {
  if (!card.quote) {
    return "";
  }
  const label = `Quotes @${esc(card.quote.handle || "post")}`;
  const href = safeQuoteHref(card);
  return href
    ? `<a class="tag qlink" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : `<span class="tag">${label}</span>`;
};

/** The quoted post's text under the meta row: context without crowding the media. */
export const quoteSnippet = (card: Card) => {
  const text = (card.quote?.text ?? "").trim();
  if (!text) {
    return "";
  }
  const href = safeQuoteHref(card);
  const snippet = `<p class="qsnip">${esc(text)}</p>`;
  return href
    ? `<a class="qinfo" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${snippet}</a>`
    : snippet;
};

const THREAD_TAGS = new Map([
  ["claimed", "Thread posting"],
  ["done", "Thread posted"],
  ["posted", "Thread posted"],
  ["posting", "Thread posting"],
  ["queued", "Thread posting"],
  ["scheduled", "Thread posting"],
]);

/** A piece stays its own card when a thread uses it; the tag says so. */
export const threadTag = (card: Card) =>
  !card.inThread || card.thread
    ? ""
    : `<span class="tag">${THREAD_TAGS.get(card.inThread) ?? "In a thread"}</span>`;

const tags = (card: Card) =>
  [
    card.edited && !card.regen ? '<span class="tag up">Updated</span>' : "",
    card.deferred ? '<span class="tag">Later</span>' : "",
  ].join("");

/** Keep link taps from starting a swipe or bubbling into card handlers. */
export const bindQuoteLinks = (root: ParentNode, signal: AbortSignal) => {
  for (const link of root.querySelectorAll<HTMLElement>("a.qlink, a.qinfo")) {
    link.addEventListener(
      "click",
      (event) => {
        event.stopPropagation();
      },
      { signal },
    );
    link.addEventListener(
      "pointerdown",
      (event) => {
        event.stopPropagation();
      },
      { signal },
    );
  }
};

const captionHtml = (card: Card) => {
  if (card.caption) {
    return `<p class="cap">${esc(card.caption)}</p>`;
  }
  // A draft may come with notes and caption options but no caption: say what it is.
  let hint = "No caption yet";
  if (card.numbers) {
    hint = `No caption yet: ${card.numbers.split("\n")[0] ?? ""}`;
  } else if (card.alts.length) {
    hint = `No caption yet · ${card.alts.length} option${card.alts.length > 1 ? "s" : ""}`;
  }
  return `<p class="cap none">${esc(hint)}</p>`;
};

const STAMPS = (go: string) =>
  `<div class="stamp r">${go}</div><div class="stamp l">SKIP</div><div class="stamp u">LATER</div>`;

const SOUND =
  '<button class="snd" type="button" aria-label="Sound"><svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M16 9l5 6M21 9l-5 6"/></svg></button>';

export const threadCardHtml = (card: Card) => {
  const first = card.parts.find((part) => part.media);
  const media = first
    ? backdrop(first) + mediaHtml(first)
    : `<div class="textcard">${esc(card.parts[0]?.text ?? card.title)}</div>`;
  const strip = card.parts
    .slice(0, 12)
    .map((part) =>
      part.thumb ? `<img src="${esc(part.thumb)}" alt="">` : '<div class="tx">Aa</div>',
    )
    .join("");
  return `<div class="media">${regenChip(card)}${media}${STAMPS("OPEN")}</div>
    <div class="txt">${regenBlock(card)}<div class="thstrip">${strip}</div>
      <p class="cap">${esc(card.parts[0]?.text ?? card.title)}</p>
      <div class="meta">${card.deferred ? '<span class="tag">Later</span>' : ""}<span class="tag">Thread · ${card.parts.length} posts</span>${esc(card.title)}</div>
      <button class="thopen" type="button">Open thread</button></div>`;
};

export const cardHtml = (card: Card) => {
  let media = `<div class="textcard">${esc(card.title || card.numbers || "Text post")}</div>`;
  if (card.media) {
    media = backdrop(card) + mediaHtml(card) + (card.kind === "video" ? SOUND : "");
  }
  const extra = [
    card.numbers ? `<p>${esc(card.numbers)}</p>` : "",
    card.source ? `<p>Source: ${esc(card.source)}</p>` : "",
    ...card.alts.map((alt) => `<p>“${esc(alt)}”</p>`),
  ].join("");
  const details = extra ? ' · <button class="mb tbtn" type="button">details</button>' : "";
  return `<div class="media">${regenChip(card)}${media}${STAMPS("POST")}</div>
    <div class="txt">${regenBlock(card)}${captionHtml(card)}
      <div class="meta">${tags(card)}${threadTag(card)}${quoteTag(card)}#${esc(card.num ?? "")} · ${esc(card.title)}${details} · <button class="tbtn mk" type="button">Make a thread</button></div>
      ${quoteSnippet(card)}<div class="more">${extra}</div></div>`;
};

const TILE_ACTIONS = (
  card: Card,
) => `<div class="tacts">${card.thread ? "" : '<button class="tbtn mk" type="button">Make a thread</button>'}
  <button class="act no" type="button" data-a="skip" aria-label="Skip" title="Skip (←)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  <button class="act lt" type="button" data-a="later" aria-label="Later" title="Send to back (↑)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg></button>
  <button class="act ed" type="button" data-a="edit" aria-label="Needs edits" title="Needs edits (↓)"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg></button>
  <button class="act go" type="button" data-a="post" aria-label="${card.thread ? "Open thread" : "Post"}" title="${card.thread ? "Open thread" : "Post"} (→)"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg></button></div>`;

/** A tile shows the card's own media, or a thread's first piece with media. */
const tileMedia = (card: Card): Media | undefined => {
  if (card.thread) {
    return card.parts.find((part) => part.media);
  }
  return card.media ? card : undefined;
};

export const tileHtml = (card: Card) => {
  const media = tileMedia(card);
  let mediaPart = '<div class="tx">Aa</div>';
  if (media?.kind === "video") {
    mediaPart = `<video src="${esc(media.media)}" ${media.thumb ? `poster="${esc(media.thumb)}" preload="none"` : 'preload="metadata"'} muted loop playsinline></video><i class="vid">Video</i>`;
  } else if (media) {
    mediaPart = `<img src="${esc(media.media)}" alt="" loading="lazy">`;
  }
  const caption = card.thread
    ? (card.parts[0]?.text ?? card.title)
    : card.caption || card.numbers || card.title;
  const threadInfo = card.thread
    ? `<span class="tag">Thread · ${card.parts.length} posts</span>`
    : threadTag(card) + quoteTag(card);
  const name = card.thread ? esc(card.title) : `#${esc(card.num ?? "")} · ${esc(card.title)}`;
  return `<button class="tmed" type="button" aria-label="Open this card">${regenChip(card)}${mediaPart}</button>
    <div class="tbody">${regenBlock(card, true)}<p class="tcap" title="${esc(caption)}">${esc(caption)}</p><div class="meta">${tags(card)}${threadInfo}${name}</div>${quoteSnippet(card)}</div>
    ${TILE_ACTIONS(card)}`;
};

/** Tiles that did not change are kept across live updates (a hovered video keeps playing). */
export const tileKey = (card: Card, batchCount: number) =>
  [
    card.id,
    card.version,
    card.quote?.url ?? "",
    card.deferred ? "L" : "",
    card.edited ? "U" : "",
    card.inThread ?? "",
    card.regen ? `${card.regen.status}:${card.regen.requestId}` : "",
    card.thread
      ? `T${card.parts.length}:${(card.parts[0]?.text ?? "").length}`
      : card.caption.length,
    card.thread ? 0 : batchCount,
  ].join("|");
