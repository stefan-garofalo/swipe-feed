// Turn Notes / source text into safe link segments: Markdown links, bare http(s) URLs, and @handles → x.com.
// Pure; the phone view renders the segments. Rejects non-http(s) schemes so Notes never become XSS vectors.

export interface NotesPlain {
  readonly kind: "text";
  readonly value: string;
}

export interface NotesLink {
  readonly href: string;
  readonly kind: "link";
  readonly label: string;
}

export type NotesSegment = NotesLink | NotesPlain;

interface BareUrlParts {
  readonly href: string;
  readonly trail: string;
}

/** Markdown [label](url), bare http(s) URL, or @handle (not already part of a word). */
const TOKEN =
  /\[(?<mdLabel>[^\]]+)\]\((?<mdHref>[^)\s]+)\)|(?<bareUrl>https?:\/\/[^\s<]+)|(?<![A-Za-z0-9_])@(?<handle>[A-Za-z0-9_]{1,15})\b/gu;

const X_STATUS =
  /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?<user>\w{1,15})\/status\/(?<id>\d{1,20})(?:[/?#].*)?$/iu;

const TRAIL = /[).,;:!?\]'"]$/u;

/** Only http/https; null for javascript:, data:, or unparseable values. */
export const safeHttpUrl = (raw: string): string | null => {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.href;
    }
    return null;
  } catch {
    return null;
  }
};

/** Peel trailing punctuation that is almost never part of the URL (keep balanced ')'). */
const splitBareUrl = (raw: string): BareUrlParts => {
  let href = raw;
  let trail = "";
  let opens = 0;
  for (const char of href) {
    if (char === "(") {
      opens += 1;
    } else if (char === ")") {
      opens -= 1;
    }
  }
  while (TRAIL.test(href)) {
    const last = href.at(-1) ?? "";
    if (last === ")" && opens >= 0) {
      break;
    }
    if (last === ")") {
      opens += 1;
    }
    trail = last + trail;
    href = href.slice(0, -1);
  }
  return { href, trail };
};

/** Compact label for Notes on a phone: X posts become `@user · post`; other URLs drop the scheme. */
export const notesLinkLabel = (href: string, markdownLabel = ""): string => {
  if (markdownLabel.length > 0) {
    return markdownLabel;
  }
  const status = X_STATUS.exec(href)?.groups;
  if (status?.user !== undefined) {
    return `@${status.user} · post`;
  }
  try {
    const url = new URL(href);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/u, "");
    const display = `${url.host}${path}${url.search}`;
    return display.length > 48 ? `${display.slice(0, 45)}…` : display;
  } catch {
    return href;
  }
};

const pushText = (segments: NotesSegment[], value: string) => {
  if (value === "") {
    return;
  }
  const last = segments.at(-1);
  if (last?.kind === "text") {
    segments[segments.length - 1] = { kind: "text", value: last.value + value };
    return;
  }
  segments.push({ kind: "text", value });
};

const pushLink = (segments: NotesSegment[], href: string, label: string) => {
  segments.push({ href, kind: "link", label });
};

/** Split Notes text into plain text and safe external links. */
export const linkifyNotes = (text: string): readonly NotesSegment[] => {
  if (text === "") {
    return [];
  }
  const segments: NotesSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      pushText(segments, text.slice(cursor, index));
    }
    const [whole] = match;
    const { bareUrl, handle, mdHref, mdLabel } = match.groups ?? {};
    if (mdLabel !== undefined && mdHref !== undefined) {
      const href = safeHttpUrl(mdHref);
      if (href === null) {
        pushText(segments, whole);
      } else {
        pushLink(segments, href, notesLinkLabel(href, mdLabel));
      }
    } else if (bareUrl !== undefined) {
      const { href: raw, trail } = splitBareUrl(bareUrl);
      const href = safeHttpUrl(raw);
      if (href === null) {
        pushText(segments, whole);
      } else {
        pushLink(segments, href, notesLinkLabel(href));
        pushText(segments, trail);
      }
    } else if (handle === undefined) {
      pushText(segments, whole);
    } else {
      pushLink(segments, `https://x.com/${handle}`, `@${handle}`);
    }
    cursor = index + whole.length;
  }
  if (cursor < text.length) {
    pushText(segments, text.slice(cursor));
  }
  return segments;
};
