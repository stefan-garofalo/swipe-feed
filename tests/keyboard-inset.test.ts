import { describe, expect, it } from "vitest";
import {
  keyboardFrameOf,
  keyboardInsetOf,
  visualViewportPinStyle,
} from "@/modules/device/keyboard-inset";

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
    expect(keyboardInsetOf(667, { height: 347, offsetTop: 40 })).toBe(280);
  });

  it("never goes negative", () => {
    expect(keyboardInsetOf(500, { height: 600, offsetTop: 0 })).toBe(0);
  });
});

describe(keyboardFrameOf, () => {
  it("carries the visible height and offset for full-screen pins", () => {
    expect(keyboardFrameOf(667, { height: 347, offsetTop: 40 })).toStrictEqual({
      inset: 280,
      offsetTop: 40,
      visibleHeight: 347,
    });
  });

  it("falls back to the layout height when visualViewport is missing", () => {
    expect(keyboardFrameOf(667, null)).toStrictEqual({
      inset: 0,
      offsetTop: 0,
      visibleHeight: 667,
    });
  });
});

describe(visualViewportPinStyle, () => {
  it("pins with top + height above the keyboard and still clears the status bar", () => {
    expect(visualViewportPinStyle({ inset: 280, offsetTop: 40, visibleHeight: 347 })).toStrictEqual(
      {
        height: 347,
        left: 0,
        paddingBottom: 0,
        paddingTop: "env(safe-area-inset-top, 0px)",
        position: "fixed",
        right: 0,
        top: 40,
      },
    );
  });

  it("falls back to 100dvh before the first client snapshot", () => {
    expect(visualViewportPinStyle({ inset: 0, offsetTop: 0, visibleHeight: 0 })).toStrictEqual({
      height: "100dvh",
      left: 0,
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
      paddingTop: "env(safe-area-inset-top, 0px)",
      position: "fixed",
      right: 0,
      top: 0,
    });
  });
});
