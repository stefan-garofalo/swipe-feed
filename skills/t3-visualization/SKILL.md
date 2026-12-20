---
name: t3-visualization
description: T3 Code's built-in visualization prompting (html_preview / html_render) adapted for swipe-feed PNG cards. Use with show-me whenever rendering a card visual.
---

# T3 Code visualization prompting

Source: pingdotgg/t3code (main, fetched 20 Dec 2026)
- apps/server/src/mcp/toolkits/html/tools.ts (tool descriptions)
- packages/shared/src/htmlRender.ts (HTML_RENDER_THEME_GUIDE, HTML_RENDER_LAYOUT_GUIDE, chart palette)
- packages/shared/src/themePalettes.ts (T3 Code dark/light colors)
Show-me's own T3 adapter is ../show-me/references/inline-html.md.

## Verbatim prompts

html_preview description:
> Check HTML before html_render. Returns PNG, contentHeight, and console output. Self-contained: inline <style> and <script>. Local images as absolute paths are inlined. Remote URLs load as-is. Theme and layout rules are in html_render.

html_render description:
> Show a finished HTML page (chart, diagram, mockup) inline in this thread, above your final reply. Do not announce or restate the page. Frame fits height to 20000px. On mobile, content past the given height scrolls. {LAYOUT_GUIDE} {THEME_GUIDE}

```ts
export const HTML_RENDER_THEME_GUIDE = [
  "Use theme CSS variables on :root, not fixed colors:",
  "--background, --foreground, --muted, --card, --popover, --secondary, --border, --ring, --primary, --accent, --destructive, --warning, --success, --info, --code-background",
  "(most have a matching -foreground; accent, destructive, and warning also have -surface),",
  "--chart-1 to --chart-6, --radius, --font-sans, --font-mono.",
  "The base sheet sets background, text, and font.",
].join(" ");

export const HTML_RENDER_LAYOUT_GUIDE = [
  `Frame width is reply width (${HTML_RENDER_COLUMN_WIDTH}px desktop, ~360px phones), on the thread background.`,
  "Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding. This wins over any rule that sets a page background.",
  "T3 adds an overridable 8px html gutter for selection rings and shadows. Use fluid widths; wrap wide tables in overflow-x:auto divs.",
  "A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights.",
  "Let content set height; vh or height:100% on html/body is rejected or loops.",
].join(" ");
```

## Theme values (T3 Code dark, default for cards)

| Var | Value |
| --- | --- |
| --background | #0a0a0a |
| --card / --muted / --code-background | #111111 |
| --foreground | #f5f5f5 |
| --muted-foreground | #818181 |
| --border | #191919 |
| --accent / --chart-1 | #346bf1 |
| --chart-2..6 (dark) | #2dd4bf #fbbf24 #c084fc #fb7185 #a3e635 |
| --chart-2..6 (light) | #0d9488 #d97706 #9333ea #e11d48 #65a30d |
| --success | (theme green) |
| --warning | #fe9a00 (surface #312108) |
| --destructive | #fb414a (surface #301214) |
| --radius | 0.625rem (10px) |

## Applying it to swipe-feed cards (1200x1500 PNG)

1. Build one self-contained HTML page per card, using the vars above on :root, never ad-hoc hex in components.
2. Translate the show-me view: mapping = table; trees/pseudocode = <pre> in --font-mono with existing vs proposed marked by color + legend; flow/sequence/state = boxes and arrows in CSS grid or inline SVG; diff = <pre> lines tinted --success / --destructive.
3. No outer card, banner title, or decorative background on the page; content starts immediately. A box with its own background gets 16px padding (scale ~2x at card size) and var(--radius) corners. Charts get fixed pixel heights; no vh or height:100%.
4. Color carries meaning only: --chart-1 (accent) for the point being made, --chart-2..6 for categories, --destructive/--warning/--success for status. Everything else --foreground / --muted-foreground on --background.
5. Preview, then fix every console error, clipped label and overflow before export (the html_preview check). Also check at ~390px if the view has columns, since cards are read on phones.
6. Do not restate the visual in the caption; the caption carries the conclusion.
