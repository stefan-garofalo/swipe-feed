import { describe, expect, it } from "vitest";
import { linkifyNotes, notesLinkLabel, safeHttpUrl } from "@/entities/feed/model/notes-links";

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

  it("linkifies bare @handles to x.com profiles", () => {
    expect(linkifyNotes("credit @devagrawal09 and @davis7")).toStrictEqual([
      { kind: "text", value: "credit " },
      { href: "https://x.com/devagrawal09", kind: "link", label: "@devagrawal09" },
      { kind: "text", value: " and " },
      { href: "https://x.com/davis7", kind: "link", label: "@davis7" },
    ]);
  });

  it("keeps punctuation around handles like (@devagrawal09, @davis7)", () => {
    expect(linkifyNotes("X timeline (@devagrawal09, @davis7)")).toStrictEqual([
      { kind: "text", value: "X timeline (" },
      { href: "https://x.com/devagrawal09", kind: "link", label: "@devagrawal09" },
      { kind: "text", value: ", " },
      { href: "https://x.com/davis7", kind: "link", label: "@davis7" },
      { kind: "text", value: ")" },
    ]);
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
