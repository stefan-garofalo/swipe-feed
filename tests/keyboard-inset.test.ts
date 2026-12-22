import { describe, expect, it } from "vitest";
import { keyboardFrameOf, keyboardInsetOf } from "@/modules/device/keyboard-inset";

describe(keyboardInsetOf, () => {
  it("is 0 when there is no visual viewport", () => {
    expect(keyboardInsetOf(667, null)).toBe(0);
  });

  it("is 0 when the visual viewport fills the layout viewport", () => {
    expect(keyboardInsetOf(667, { height: 667, offsetTop: 0 })).toBe(0);
  });

  it("answers the covered bottom band when the keyboard shrinks the visual viewport", () => {
    // iPhone SE-sized layout viewport with a ~280px keyboard.
    expect(keyboardInsetOf(667, { height: 387, offsetTop: 0 })).toBe(280);
  });

  it("subtracts a scrolled visual viewport offset (iOS rubber-band)", () => {
    expect(keyboardInsetOf(667, { height: 387, offsetTop: 40 })).toBe(240);
  });

  it("never goes negative", () => {
    expect(keyboardInsetOf(500, { height: 600, offsetTop: 0 })).toBe(0);
  });
});

describe(keyboardFrameOf, () => {
  it("carries the visible height for max-height caps", () => {
    expect(keyboardFrameOf(667, { height: 387, offsetTop: 0 })).toStrictEqual({
      inset: 280,
      visibleHeight: 387,
    });
  });

  it("falls back to the layout height when visualViewport is missing", () => {
    expect(keyboardFrameOf(667, null)).toStrictEqual({ inset: 0, visibleHeight: 667 });
  });
});
