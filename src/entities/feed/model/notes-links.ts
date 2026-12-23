// Turn Notes / source text into safe link segments: Markdown links and bare http(s) URLs. On X only exact post URLs
// link: @handles and profile URLs stay plain text.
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

/** Markdown [label](url) or bare http(s) URL. */
const TOKEN = /\[(?<mdLabel>[^\]]+)\]\((?<mdHref>[^)\s]+)\)|(?<bareUrl>https?:\/\/[^\s<]+)/gu;

/** The hosts that serve X profiles; docs.x.com and the like are ordinary sites. */
const X_HOST = /^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com\.?$/u;

const X_STATUS =
  /^(?:https?:\/\/)?(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com\/(?<user>\w{1,15})\/status\/(?<id>\d{1,20})(?:[/?#].*)?$/iu;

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

/** Whether Notes may link a safe URL: any site, but on X only an exact post, never a profile. */
const isLinkable = (href: string) => !X_HOST.test(new URL(href).hostname) || X_STATUS.test(href);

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
    const { bareUrl, mdHref, mdLabel } = match.groups ?? {};
    if (mdLabel !== undefined && mdHref !== undefined) {
      const href = safeHttpUrl(mdHref);
      if (href === null) {
        pushText(segments, whole);
      } else if (isLinkable(href)) {
        pushLink(segments, href, notesLinkLabel(href, mdLabel));
      } else {
        pushText(segments, mdLabel);
      }
    } else if (bareUrl !== undefined) {
      const { href: raw, trail } = splitBareUrl(bareUrl);
      const href = safeHttpUrl(raw);
      if (href === null || !isLinkable(href)) {
        pushText(segments, whole);
      } else {
        pushLink(segments, href, notesLinkLabel(href));
        pushText(segments, trail);
      }
    }
    cursor = index + whole.length;
  }
  if (cursor < text.length) {
    pushText(segments, text.slice(cursor));
  }
  return segments;
};
