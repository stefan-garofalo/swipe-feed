import { describe, expect, it, vi } from "vitest";
import {
  intentPostHref,
  loadShareFile,
  sharePrepared,
  shareTextOf,
} from "@/features/handoff/share";

describe("sharePrepared tap activation", () => {
  it("calls navigator.share with the preloaded File and does not fetch on tap", async () => {
    const file = new File(["img"], "swipe-feed.jpg", { type: "image/jpeg" });
    const share = vi.fn<(data: ShareData) => Promise<void>>(() => Promise.resolve());
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const pending = sharePrepared(
      { canShare: () => true, share },
      { file, text: shareTextOf("Hello", "https://x.com/a/status/1") },
    );
    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0]?.[0]).toStrictEqual({
      files: [file],
      text: "Hello\nhttps://x.com/a/status/1",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    await expect(pending).resolves.toBe("shared");
    fetchSpy.mockRestore();
  });

  it("loadShareFile is the preload path used when the sheet opens", async () => {
    const blob = new Blob(["png"], { type: "image/png" });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(blob, { status: 200 }));
    const file = await loadShareFile({
      kind: "still",
      media: "https://cdn.example/card.jpg",
      thumb: null,
    });
    expect(fetchSpy).toHaveBeenCalledWith("https://cdn.example/card.jpg");
    expect(file).toBeInstanceOf(File);
    expect(file?.type).toBe("image/png");
    fetchSpy.mockRestore();
  });
});

describe("sharePrepared AbortError", () => {
  it("returns aborted and does not treat cancel as a fallback trigger", async () => {
    const abort = Object.assign(new Error("Share canceled"), { name: "AbortError" });
    const share = vi.fn<(data: ShareData) => Promise<void>>(() => Promise.reject(abort));
    await expect(
      sharePrepared({ canShare: () => true, share }, { file: null, text: "Hello" }),
    ).resolves.toBe("aborted");
  });
});

describe("intent link fallback", () => {
  it("builds https://x.com/intent/post with caption and quote link", () => {
    expect(intentPostHref("Hello world", "https://x.com/EffectTS_/status/1")).toBe(
      "https://x.com/intent/post?text=Hello+world&url=https%3A%2F%2Fx.com%2FEffectTS_%2Fstatus%2F1",
    );
  });

  it("returns failed on a non-abort share error so the UI can point at the intent link", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(() =>
      Promise.reject(new Error("NotAllowedError")),
    );
    await expect(
      sharePrepared({ canShare: () => false, share }, { file: null, text: "Hello" }),
    ).resolves.toBe("failed");
  });
});
