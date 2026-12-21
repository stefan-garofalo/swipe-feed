import { describe, expect, it } from "vitest";
import {
  attachedCaption,
  captionLabel,
  captionOptions,
  detailMedia,
  detailRequestLine,
  requestFactLabel,
} from "@/entities/feed";

describe("details sheet presentation", () => {
  it("prefers the decision caption when the post is scheduled or posted", () => {
    expect(
      attachedCaption({
        caption: "Draft caption",
        decision: {
          caption: "Scheduled caption",
          error: null,
          note: null,
          requestId: "r1",
          scheduleAt: "2026-03-22T17:00:00.000Z",
          status: "scheduled",
          tweetUrl: null,
        },
      }),
    ).toBe("Scheduled caption");
    expect(
      attachedCaption({
        caption: "Draft caption",
        decision: null,
      }),
    ).toBe("Draft caption");
  });

  it("labels the caption from where the post is now", () => {
    expect(captionLabel("scheduled")).toBe("Scheduled caption");
    expect(captionLabel("queued")).toBe("Scheduled caption");
    expect(captionLabel("posted")).toBe("Posted caption");
    expect(captionLabel("queue")).toBe("Caption");
  });

  it("shows media, falling back to the thumb when that is all there is", () => {
    expect(detailMedia({ media: "/api/media/a.jpg", thumb: "/api/media/t.jpg" })).toBe(
      "/api/media/a.jpg",
    );
    expect(detailMedia({ media: null, thumb: "/api/media/t.jpg" })).toBe("/api/media/t.jpg");
    expect(detailMedia({ media: null, thumb: null })).toBeNull();
  });

  it("lists caption proposals without repeating the attached caption", () => {
    expect(captionOptions(["Alpha", "Beta", "Alpha", ""], "Beta")).toStrictEqual(["Alpha"]);
  });

  it("keeps edit-request history wording separate from post schedule state", () => {
    expect(requestFactLabel({ kind: "edit" })).toBe("Edit request");
    expect(requestFactLabel({ kind: "post" })).toBe("Post request");
    expect(
      detailRequestLine({
        kind: "edit",
        status: "done",
        updated: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
      }),
    ).toMatch(/^Revised card is back in the feed · /u);
    expect(
      detailRequestLine({
        kind: "edit",
        status: "done",
        updated: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
      }),
    ).not.toMatch(/\bedit · done\b/u);
  });
});
