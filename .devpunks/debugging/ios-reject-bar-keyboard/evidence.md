# Evidence

## Reproduction

- Status: `reproduced` (code + screenshot; layout math)
- Symptom: after skip, "Why skip?" bar; with the field focused, Save reason / Not now sit below the visual viewport (behind the keyboard). Screenshot: bar cut at textarea bottom edge.
- Expected: whole bar (title, close, field, Save, Not now) above the keyboard and tappable.
- Cited: owner screenshot; `feed-screen.tsx` shell `fixed … h-[var(--app-h,100dvh)] overflow-hidden`; `reject-bar.tsx` `absolute … bottom-2`; iOS keeps layout viewport tall while `visualViewport` shrinks; `interactiveWidget: "resizes-content"` does not change that on iOS Safari / home-screen WKWebView.

## Evidence matrix

| Hypothesis | Status | Evidence |
| --- | --- | --- |
| H1: Shell pinned to full height + overflow hidden; bar absolute to shell bottom sits behind keyboard because iOS does not shrink the layout viewport | `confirmed` | Shell + RejectBar positioning; mobile-native notes; vaul itself uses `visualViewport` for drawers; screenshot matches bar clipped at keyboard top |
| H2: `--app-h` / full-screen guard alone causes it (Safari without standalone) | `rejected` | Bug reported for unknown home-screen vs Safari; without `--app-h` shell still uses `100dvh` + `overflow-hidden` and absolute bottom; same failure mode |
| H3: ReasonForm / textarea CSS clips its own buttons | `rejected` | Buttons are siblings below the field; screenshot shows bar container truncated, not inner form clip |
| H4: Vaul drawers (post / skipped / edit) share the same bug | `inconclusive` → treat as OK for now | Panel uses `repositionInputs`; vaul sets `bottom` from `innerHeight - visualViewport.height`. Out of RejectBar scope unless a later run proves failure |
| H5: First Save tap missed because keyboard-close moves the button | `confirmed` (secondary) | Classic iOS blur-before-click; fix with pointerdown `preventDefault` on actions so focus does not drop before the press |

## Root cause

The feed shell is a fixed, full-viewport, `overflow-hidden` frame. RejectBar is absolutely anchored to that frame's bottom. On iOS the on-screen keyboard shrinks `visualViewport` but not the layout viewport, so the bar (and its Save / Not now actions) remain in the obscured region.

## Criteria result

`fix` — bounded UI positioning + press handling; no product decision; no Convex/schema change.

## Fix

- `useKeyboardFrame` / `keyboardFrameOf` track `visualViewport` inset + visible height.
- `RejectBar` sets `bottom: inset+8` and `maxHeight` from the visible height (does not touch `--app-h`).
- `ReasonForm` caps the textarea (`max-h-28 overflow-y-auto`) and uses `pointerdown` `preventDefault` on actions so the first Save tap is not swallowed when the keyboard would close.
- Panels (post caption, skipped edit, regenerate, batch, thread) already use Vaul `repositionInputs`; no change.

## Verification

- `npm run typecheck` / `npm test` (268) / `npm run lint` / `npm run build`: pass
- `node tests/e2e/ui.ts` (Chromium, iPhone 14 + 375×667): reject-bar keyboard checks pass; save works
- Screenshot: `/opt/cursor/artifacts/reject-bar-keyboard/phone-reject-bar-keyboard-375.png`
- WebKit iPhone profile: not run — Playwright WebKit host deps missing on this Linux VM
- Real iPhone Safari / home-screen WKWebView: not verified on device
