import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { linkifyNotes, notesLinkLabel, safeHttpUrl } from "@/entities/feed/model/notes-links";
import { NotesText } from "@/entities/feed/views/notes-text";

const render = (text: string) => renderToStaticMarkup(createElement(NotesText, { text }));
const hrefs = (html: string) =>
  [...html.matchAll(/<a [^>]*href="(?<href>[^"]*)"/gu)].map((match) => match.groups?.href);

const scriptUrl = (payload: string) => `javascript:${payload}`;

describe("safe http URLs", () => {
  it("keeps http and https", () => {
    expect(safeHttpUrl("https://x.com/a/status/1")).toBe("https://x.com/a/status/1");
    expect(safeHttpUrl("http://example.com/path")).toBe("http://example.com/path");
  });

  it("rejects script and other schemes", () => {
    expect(safeHttpUrl(scriptUrl("alert(1)"))).toBeNull();
    expect(safeHttpUrl("data:text/html,hi")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
  });
});

describe("notes link labels", () => {
  it("uses the Markdown label when given", () => {
    expect(notesLinkLabel("https://x.com/a/status/1", "thread")).toBe("thread");
  });

  it("compacts X status URLs", () => {
    expect(notesLinkLabel("https://x.com/devagrawal09/status/1234567890123456789")).toBe(
      "@devagrawal09 · post",
    );
  });
});

describe("notes linkify", () => {
  it("renders Markdown links with the label text", () => {
    expect(linkifyNotes("see [the post](https://x.com/a/status/1) now")).toStrictEqual([
      { kind: "text", value: "see " },
      { href: "https://x.com/a/status/1", kind: "link", label: "the post" },
      { kind: "text", value: " now" },
    ]);
  });

  it("linkifies bare X post URLs with a compact label", () => {
    expect(
      linkifyNotes("ref https://x.com/devagrawal09/status/1234567890123456789 end"),
    ).toStrictEqual([
      { kind: "text", value: "ref " },
      {
        href: "https://x.com/devagrawal09/status/1234567890123456789",
        kind: "link",
        label: "@devagrawal09 · post",
      },
      { kind: "text", value: " end" },
    ]);
  });

  it("keeps bare @handles as plain text", () => {
    for (const text of [
      "credit @devagrawal09 and @davis7",
      "X timeline (@devagrawal09, @davis7)",
    ]) {
      expect(linkifyNotes(text)).toStrictEqual([{ kind: "text", value: text }]);
    }
  });

  it.each([
    "https://x.com/handle",
    "https://x.com/handle/",
    "https://x.com/handle?s=20",
    "https://x.com/handle/with_replies",
    "https://x.com/handle/status/",
    "https://x.com/a/status/1/../../../handle",
    "https://twitter.com/handle",
    "http://www.twitter.com/handle",
    "https://mobile.x.com/handle",
    "https://m.twitter.com/handle",
    "HTTPS://X.COM/handle",
    "https://x.com./handle",
    "https://user@x.com/handle",
  ])("never links the X profile URL %s", (url) => {
    expect(linkifyNotes(`see (${url}).`)).toStrictEqual([{ kind: "text", value: `see (${url}).` }]);
    expect(linkifyNotes(`see [their work](${url}) now`)).toStrictEqual([
      { kind: "text", value: "see their work now" },
    ]);
  });

  it.each([
    "https://twitter.com/handle/status/123456",
    "https://x.com/handle/status/123456?s=20",
    "https://m.twitter.com/handle/status/123456",
  ])("links the tweet URL %s", (url) => {
    expect(linkifyNotes(url)).toStrictEqual([{ href: url, kind: "link", label: "@handle · post" }]);
  });

  it("still links other sites, X's own subdomains included", () => {
    for (const url of ["https://docs.x.com/overview", "https://netflix.com/title"]) {
      expect(linkifyNotes(url)).toStrictEqual([
        { href: url, kind: "link", label: url.replace("https://", "") },
      ]);
    }
  });

  it("rejects unsafe Markdown hrefs as plain text", () => {
    const evil = scriptUrl("alert(1)");
    expect(linkifyNotes(`bad [click](${evil}) ok`)).toStrictEqual([
      { kind: "text", value: `bad [click](${evil}) ok` },
    ]);
  });

  it("strips trailing punctuation from bare URLs", () => {
    expect(linkifyNotes("see https://example.com/path).")).toStrictEqual([
      { kind: "text", value: "see " },
      { href: "https://example.com/path", kind: "link", label: "example.com/path" },
      { kind: "text", value: ")." },
    ]);
  });

  it("does not treat @ inside a word as a handle", () => {
    expect(linkifyNotes("email me@example.com")).toStrictEqual([
      { kind: "text", value: "email me@example.com" },
    ]);
  });
});

describe("rendered notes", () => {
  const TWEET = "https://x.com/handle/status/123456";

  it("renders a bare @handle as plain text", () => {
    expect(render("@handle")).toBe("<p><span>@handle</span></p>");
  });

  it("renders a bare profile URL as plain text", () => {
    expect(render("https://x.com/handle")).toBe("<p><span>https://x.com/handle</span></p>");
  });

  it("renders a tweet URL as a link to exactly that URL, in a new tab", () => {
    const html = render(TWEET);
    expect(hrefs(html)).toStrictEqual([TWEET]);
    expect(html).toContain('rel="noopener noreferrer" target="_blank">@handle · post</a>');
  });

  it("links only the tweet in a mixed line", () => {
    const html = render(`inspired by @handle + ${TWEET}`);
    expect(hrefs(html)).toStrictEqual([TWEET]);
    expect(html).toContain("<span>inspired by @handle + </span>");
  });
});
