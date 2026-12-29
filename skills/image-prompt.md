# Image instructions (send this whole file to Gemini 4 Neon, verbatim, for every image)

You make the image. Return one complete `card.tsx` file and nothing else: a React 19 + TypeScript module whose default export is one component that takes no props. Do not return an HTML document. The render kit compiles your file with Tailwind v4, adds the T3 dark theme and base sheet, turns it into the one self-contained HTML page that T3 expects, and takes the PNG (728px wide, 3x). It changes nothing in your design.

Mandatory: everything visible in the image is made with dithercn components (TEXT 4, TEXT 5). Import them exactly as the docs do, for example `import { DitherCard } from "@/components/dithercn/dither-card"`, and the engine from `@/lib/dither` (`cn` is in `@/lib/utils`). Where no component exists (for example arrows, connectors and flow lines), draw it with the dithercn engine: `FillPattern` or `DitherPattern` fills in SVG, `fillStyle` or `ditherMaskStyle` on DOM layers, or `DitherShader`. Plain elements are only for text and layout boxes. Use only components and props listed in TEXT 5; never invent a prop. No remote URLs, no fetches, no `<img>` from the web; images are `data:` URLs only.

Which text decides what: T3's layout and theme rules (TEXT 1, TEXT 2) and show-me (TEXT 3, 3b) choose the view and the layout. dithercn (TEXT 4, TEXT 5) supplies the components that draw it. Where they conflict, the resolution is: T3's dark theme colours, dithercn's components. The kit maps dithercn's colours to T3: ink = #346bf1 (T3 accent), paper = #0a0a0a (T3 background), green = --success, orange = --warning, red = --destructive, grey = --muted-foreground, purple = --chart-4, pink = --chart-5; every shadcn token maps to its T3 value. The card is always dark; ignore dithercn's light-mode, landing-page, hover, scroll and "check at several widths" advice, and keep its colour and quality rules.

This is a still image, not a page: the kit uses reduced motion and waits until the frame stops changing, so animation, hover, tooltips, scrubbing and scroll effects never show. Do not rely on them, and do not use components whose look needs motion or scrolling (`ScrollRevealImage`, `ScrambleText`, `DissolveText`, `LogoMarquee`, `Loader`, `Dropzone`). Use at most 8 shader (WebGL) components in one card; more than 8 fall back to a blur and the render fails. Do not put a dither glow or fill behind text: keep labels on solid `bg-card` or the page background so they stay readable when the image is shown at half width on a phone (labels 13px or larger). Keep every element inside its parent's height and inside 712px of width; the render fails on overflow.

How the texts map to a card: the host is the T3 Code inline renderer. The kit does the html_preview and html_render steps for you: it reports contentHeight and fails on compile errors, console or page errors, overflow, remote URLs or missing dithercn imports, and any fix comes back to you. The caption in the X post is the "textual conclusion", so never put caption text in the image. The card is always dark. When the card quotes a post, the image adds to that post and never contradicts it: do not show the thing the post presents as failing, wrong or not enough.

## TEXT 1 (verbatim): T3 Code html_preview tool description

Check HTML before html_render. Returns PNG, contentHeight, and console output. Self-contained: inline <style> and <script>. Local images as absolute paths are inlined. Remote URLs load as-is. Theme and layout rules are in html_render.

## TEXT 2 (verbatim): T3 Code html_render tool description

Show a finished HTML page (chart, diagram, mockup) inline in this thread, above your final reply. Do not announce or restate the page. Frame fits height to 20000px. On mobile, content past the given height scrolls. Frame width is reply width (728px desktop, ~360px phones), on the thread background. Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding. This wins over any rule that sets a page background. T3 adds an overridable 8px html gutter for selection rings and shadows. Use fluid widths; wrap wide tables in overflow-x:auto divs. A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights. Let content set height; vh or height:100% on html/body is rejected or loops. Use theme CSS variables on :root, not fixed colors: --background, --foreground, --muted, --card, --popover, --secondary, --border, --ring, --primary, --accent, --destructive, --warning, --success, --info, --code-background (most have a matching -foreground; accent, destructive, and warning also have -surface), --chart-1 to --chart-6, --radius, --font-sans, --font-mono. The base sheet sets background, text, and font.

Theme values the renderer injects on :root:

:root{color-scheme:dark;--background:#0a0a0a;--foreground:#f5f5f5;--muted:#111111;--muted-foreground:#818181;--card:#111111;--card-foreground:#f5f5f5;--popover:#111111;--popover-foreground:#f5f5f5;--secondary:#111111;--secondary-foreground:#f5f5f5;--border:#191919;--input:#1e1e1e;--ring:#346bf1;--primary:#346bf1;--primary-foreground:#ffffff;--accent:#346bf1;--accent-foreground:#ffffff;--accent-surface:#141414;--accent-surface-foreground:#f5f5f5;--destructive:#fb414a;--destructive-foreground:#ff6467;--destructive-surface:#301214;--warning:#fe9a00;--warning-foreground:#ffb900;--warning-surface:#312108;--success:#10b981;--success-foreground:#34d399;--info:#3b82f6;--info-foreground:#60a5fa;--code-background:#111111;--code-foreground:#f5f5f5;--chart-1:#346bf1;--chart-2:#2dd4bf;--chart-3:#fbbf24;--chart-4:#c084fc;--chart-5:#fb7185;--chart-6:#a3e635;--radius:0.625rem;--font-sans:-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;--font-mono:"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace}

## TEXT 3 (verbatim): show-me SKILL.md

---
name: show-me
description: Show the current topic visually when the user explicitly asks to explain, show, visualize, or walk through it, or when it contains three or more mappings, branches, dependencies, steps, states, or interacting parts whose relationships are harder to understand in prose.
---

# Show Me

Help the user understand the current topic visually. Skip the preamble. Pick the smallest view that makes the key relationship clear, then place a brief textual conclusion next to it.

The visual is a presentation layer. It does not replace the authority of requirements, specifications, plans, tickets, source code, evidence, approvals, or verdicts. Preserve their labels, status, uncertainty, ordering, and ownership. Surface contradictions instead of resolving them in the visual.

## Choose the View

Show logic or an algorithm as pseudocode:

```text
on(save)
  if content is unchanged
    return cached result
  write new content
  return fresh result
```

Show runtime control flow as a call tree:

```text
submitForm
  createSession
    persistPrompt
    launchAgent
  navigateToSession
```

Show UI structure as a component tree, including only state and module boundaries that matter:

```tsx
<SessionPage> (apps/example/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunSkillButton> (packages/ui)
```

Show file responsibility or a broad refactor as a shallow file tree:

```text
src/
├── commands/       # parses user actions
├── sessions/       # owns session state
└── transport/      # sends API requests
```

Show a mapping where each row carries two or more attributes as a Markdown table:

| Route       | Label | Contents          |
| ----------- | ----- | ----------------- |
| `/sessions` | Inbox | active sessions   |
| `/settings` | Setup | provider accounts |

Show component interaction, control flow, or data flow with Mermaid:

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Daemon
    User->>UI: choose command
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

Use `diff` when the point is what changes and the surrounding shape already exists. Match the diff shape to the topic:

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
-  navigateToSession
+  navigateToSession
+    subscribeToEvents
```

Show the whole block when most of it is new, omitted context would hide ownership or order, or the user needs a copyable target shape:

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1)
  return `use the ${skillName} skill`
}
```

Use one view when it is sufficient. Combine views only when each answers a distinct part of the question.

Keep text fences narrow: every pseudocode, tree, and diff line fits in 80 columns. Columns belong in a table or rendered HTML, where the chat column cannot wrap them.

## Rendered HTML

The catalog above picks the view's shape. Render that shape on the first surface the host supports:

1. **Inline renderer.** When the host has one, render every view through it, whatever its size. In T3 Code that is `html_preview` then `html_render`, and the tools can load on demand: follow [inline HTML](references/inline-html.md) to load, build, check, and render the page above the reply.
2. **HTML file.** Create one focused HTML diagram, infographic, or short slide deck only when the user has explicit artifact intent and the environment supports both creating the file and presenting it through an available opener.
3. **Markdown.** Otherwise render the smallest inline table, text, diff, code, or Mermaid view.

The inline page takes the host theme. An HTML file matches the product's colors, type, spacing, and components. Both use real labels and data and support desktop and mobile.

## Completion

Place each visual next to its textual conclusion. Keep only the calls, files, props, states, mappings, and boundaries needed for the current question. Completion requires that the view is rendered through the inline renderer whenever the host has one, every multi-column mapping sits in a table or rendered HTML, every text fence line fits in 80 columns, the conclusion remains traceable to the authoritative source, and the visual introduces no new decision, evidence, approval, or certainty.

These criteria bind the final reply even when `show-me` shares the prompt with research, subagents, or another skill: apply the view choice to the reply that closes the turn.


## TEXT 3b (verbatim): show-me references/inline-html.md

# Inline HTML

The T3 Code inline renderer shows one self-contained HTML page in the thread,
above the reply. When the host is T3 Code, it is the surface for every
`show-me` view.

## Load the Tools

- The tools are `html_preview` and `html_render` on the `t3-code` MCP server.
  The harness sets the prefix: `mcp__t3-code__html_render` in Claude Code,
  `mcp__t3_code__html_render` in Codex.
- Claude Code defers MCP tools: the name is listed, the schema is not. Load
  both before the first call with ToolSearch
  `select:mcp__t3-code__html_preview,mcp__t3-code__html_render`.
- A tool absent from the first tool list still counts as available until one
  load attempt fails. Only then fall back to the next surface in
  [Rendered HTML](../SKILL.md#rendered-html).

## Build the Page

- One complete document with inline `<style>` and `<script>`.
- Take every color, font, and radius from the injected theme variables:
  `--foreground`, `--muted-foreground`, `--border`, `--card`, `--accent`,
  `--accent-surface`, `--success`, `--warning`, `--destructive`,
  `--chart-1` to `--chart-6`, `--radius`, `--font-sans`, `--font-mono`.
- The page is part of the reply: `html`, `body`, and the outermost element
  keep the thread background, a fluid width, and no horizontal padding. A
  panel that needs its own background gets at least 16px padding and
  `var(--radius)` corners. Start with the content; the reply text carries the
  heading.
- Content sets the height. Give charts fixed pixel heights; use no `vh`-family
  units and no `height: 100%` on `html` or `body`.
- Translate the chosen view shape:
  - mapping: an HTML table;
  - call tree, file tree, module tree, pseudocode, interface sketch: `<pre>`
    in `--font-mono`, with existing and proposed parts marked by color and a
    legend;
  - flow, sequence, dependency, or state view: boxes and arrows in CSS grid or
    inline SVG;
  - diff: `<pre>` lines tinted with `--success` and `--destructive`.
- Use the authority's exact labels: question ids, paths, symbols, status.

## Check and Render

1. Call `html_preview` at the default 728px width. Fix every console error,
   clipped label, and horizontal overflow. For a view with columns, preview
   again at 390px.
2. Call `html_render` with the preview's `contentHeight` and a short title.
3. Write the reply below it. The reply adds what the page leaves out: the
   textual conclusion, the questions, and the next step.

Completion: `html_render` returned success, and the reply carries the textual
conclusion.

## TEXT 4 (verbatim): dithercn SKILL.md and its references

### skills/dithercn/SKILL.md

---
name: dithercn
description: Build any dithered visual with the dithercn engine (dither-core, in lib/dither) in a React or shadcn app. Use when the user wants a dither, a dithered or Bayer or halftone or pixel texture, or a dithered background, hero, chart, meter, card, loader, text or image for a landing page or dashboard, or when code imports lib/dither or components/dithercn.
---

# dithercn

dithercn is a dither engine. `dither-core` (installed into `lib/dither`) turns a tone you compute into ordered dither dots, in your theme's colours, with motion, resizing and reduced motion handled. You build the dither the user asked for on top of it. The dithercn components are examples of what the engine can do, not a menu to pick from. Install one only when it is exactly what the user asked for. Otherwise write your own, and borrow technique from the closest example's source.

## 1. Set up the engine

Find the engine: `lib/dither/index.ts`, under the `lib` alias in `components.json` (imports below use `@/lib/dither`; use the project's alias). If it is missing, install it from the dithercn registry:

```bash
npx shadcn@latest add https://dithercn.dev/r/dither-core.json
```

If it exists, check that it is current: `grep -q colorField lib/dither/shader.tsx` (with the project's path). An engine installed before `colorField` existed lacks it and the `spectrum` and `paletteColor` helpers, and TypeScript reports `Property 'colorField' does not exist`. Replace the engine's files; this keeps the project's `lib/utils.ts` (`yes n` answers no to every question about overwriting a file) and restores `lib/dither/export.ts`:

```bash
rm -rf lib/dither && yes n | npx shadcn@latest add https://dithercn.dev/r/dither-core.json https://dithercn.dev/r/dither-export.json
```

Don't use `--overwrite`: it also replaces `lib/utils.ts`. If the project edited files inside `lib/dither`, tell the user before replacing them.

That also installs `dither-tokens`: the CSS variables `--dither-ink`, `--dither-paper`, `--dither-cell`, `--dither-bloom` and `--dither-color-<name>`, written into the project's global CSS and mapped to the shadcn `--primary` and `--background`. The engine needs React 19 and Tailwind CSS v4.

Done when `lib/dither/index.ts` exists, `lib/dither/shader.tsx` mentions `colorField`, and the global CSS defines `--dither-ink`.

## 2. Pick the technique

| The user wants                                                                                                                        | Use                                                                           | Read                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| A surface whose tone varies per pixel or moves: gradients, glows, noise, contours, waves, rings, any shape you can describe with math | `DitherShader` with a GLSL `field`                                            | [fields.md](references/fields.md)                      |
| A static fill inside SVG shapes: bars, arcs, gauges, meters, rings, icons, maps                                                       | `FillPattern` or `DitherPattern` in `<defs>`, `fill="url(#id)"`               | [engine-api.md](references/engine-api.md#static-fills) |
| A static fill on a DOM element: a block, band, border, progress bar, skeleton                                                         | `fillStyle(variant)` or `ditherMaskStyle(level)` on an empty layer            | [engine-api.md](references/engine-api.md#static-fills) |
| Many hues at once: a rainbow, a spectrum, RGB, a different colour per line or shape                                                   | `DitherShader` with a `field` for the shape and a `colorField` for the colour | [fields.md](references/fields.md#colour)               |
| A photo or logo, dithered                                                                                                             | `ditherImage` on canvas pixels                                                | [engine-api.md](references/engine-api.md#images)       |
| A PNG, SVG or CSS file, or a background with no JavaScript                                                                            | `dither-export`                                                               | [engine-api.md](references/engine-api.md#export)       |

Combine them freely: a dashboard card can hold an SVG meter with `FillPattern` over a `DitherShader` glow.

The examples in [examples.md](references/examples.md) (written when the skill is installed; if it's missing, read https://dithercn.dev/.well-known/agent-skills/dithercn/references/examples.md) are references. If the user asked for exactly one of them, install it. If not, write your own: read the closest example's source for its field or SVG, then build the design the user described. Never swap the request for an example that is merely nearby, and never guess at an example's props; read its docs page or source.

Done when every visual in the request has a technique.

## 3. Build it

If the dither is for a landing page, or a section of one, read [landing-pages.md](references/landing-pages.md) before anything else. A good dither on a generic page still looks generated: the page has to be about the product, and the dither has to come from it.

1. Read the reference named for your technique, and [recipes.md](references/recipes.md) for complete, working components to adapt.
2. Write the component in its own file. `"use client"` when it uses `DitherShader`, hooks or a canvas; `FillPattern`, `DitherPattern`, `fillStyle` and `ditherMaskStyle` render on the server.
3. Give it typed props for what the user would tweak (colour, intensity, speed, scale, value), with defaults that already look good.
4. Place it with [placement.md](references/placement.md): a shader fills a positioned parent (`absolute inset-0`), and content sits in a sibling above it.
5. Colour it with [theme.md](references/theme.md): palette names such as `"ink"` and `"blue"`, or CSS variables, so it follows light and dark.

Done when the component renders the requested look with no `[dither-core]` errors in the console.

## 4. Check it in a browser

Open the page and look at it. Screenshot it if you can, at desktop and phone widths, in light and dark mode, and once with reduced motion (`prefers-reduced-motion: reduce`). Hold it to [quality.md](references/quality.md).

Done when every check in quality.md passes. A screenshot that shows flat colour, a solid block or an empty box means the field returns the wrong range or the parent has no size: fix it and look again.

## Rules for every dither

- A field returns a continuous tone in [0, 1]: 0 paper, 1 ink. The engine quantises and dithers it, so write smooth math (`smoothstep`, `exp`, `mix`) and leave thresholds and Bayer matrices to the engine.
- `uv` runs 0 to 1 on both axes with y up. Multiply x by `res.x / res.y` before measuring distances, or circles stretch into ovals.
- Paint with theme colours (`"ink"`, palette names, `--css-variables`). Literal colours, and `spectrum()` in a `colorField`, are for when the user asks for specific colours or a rainbow.
- Text sits on clear ground. Fade the tone down where text goes: to 0 for lines and sparse patterns, to 0.2 or less for soft fills. Text contrast stays at 4.5:1 or better.
- Motion is slow, a drift of a few percent of the box per second. Choose `stillTime` so the reduced-motion frame looks finished.


### skills/dithercn/references/engine-api.md

# dither-core API

Everything imports from `@/lib/dither` (the project's `lib` alias), except export functions, which live in `@/lib/dither/export`. The installed source in `lib/dither/` is the final word; each export has a doc comment.

## Shared types

```ts
type DitherColor = DitherColorName | string;
// A palette name ("ink" | "blue" | "purple" | "green" | "pink" | "orange" | "red" | "grey"),
// a CSS variable name ("--chart-1"), or any CSS colour ("var(--chart-1)", "oklch(0.7 0.15 272)", "#fff", "transparent").
// Names win over CSS keywords: "red" is the dithercn red.

type DitherPalette = readonly [DitherColor, DitherColor, ...DitherColor[]];
// From tone 0 (paper) to tone 1 (ink). At least two.

type DitherMatrix = "bayer2" | "bayer4" | "bayer8" | "blue-noise";
```

Matrices: `bayer4` is the default, a regular printed crosshatch with 17 tones. `bayer8` has 65 tones and finer gradients. `bayer2` is chunky, 5 tones. `blue-noise` is a 64×64 tile with no visible grid, like film grain; best for large soft surfaces.

`level` (static fills) and tone (shaders) both mean coverage from 0 (no cells inked) to 1 (all). With `bayer4`, `k / 16` inks exactly k of every 16 cells.

## DitherShader

A client component that draws a GLSL field as a dither on a WebGL canvas at one canvas pixel per cell, scaled up with crisp edges.

```tsx
<DitherShader
  field={FIELD} // GLSL defining float field(vec2 uv, vec2 res, float t). See fields.md.
  colorField={COLOR_FIELD} // optional GLSL defining vec3 (or vec4) colorField(vec2 uv, vec2 res, float t): the ink colour per cell. See fields.md#colour.
  uniforms={{ glowCentre: [0.5, 0.2], glowSize: 0.4 }} // declared for you: number → float, [a,b] → vec2, up to vec4
  matrix="bayer4" // default "bayer4"
  levels={17} // tones the field snaps to before dithering, 2 to 256. Default: every tone the matrix draws
  cell={3} // cell size in CSS px. Default: --dither-cell, or 3
  palette={["--dither-paper", "--dither-ink"]} // default
  speed={1} // time multiplier, default 1. Changing it never jumps the motion
  animate // default true. false stops motion: holds the current frame, or draws stillTime if it never moved
  fps={30} // frame cap, default 30
  stillTime={0} // seconds of field time shown under reduced motion, or when animate starts false
  fallback={
    <div className="absolute inset-0 bg-linear-to-t from-dither-ink/30 to-transparent" />
  }
  className="absolute inset-0" // plus any div prop: style, ref, id, data-*
/>
```

- The root is `relative overflow-hidden pointer-events-none`, `aria-hidden` by default. It renders no children: put content in a sibling.
- It sizes to its box. A box with no height draws nothing.
- `fallback` shows before the first frame, without WebGL, and while the shader is far offscreen. Default: flat `palette[0]`. Make it resemble the dither (a CSS gradient in the ink colour).
- Free behaviour: resize observer, whole-device-pixel cells, theme changes re-read the palette, pauses offscreen and in hidden tabs, a still frame under reduced motion, context loss recovery. At most 8 shaders hold a WebGL context at once (`MAX_LIVE_CONTEXTS`); past that, a shader coming on screen takes one from a shader just off screen, never from one still on screen, and waits otherwise, showing `fallback`.
- `data-state` on the root: `running`, `paused` (offscreen or hidden tab), `static` (reduced motion or `animate={false}`), `fallback` (no frame drawn).
- With `colorField`, each cell is either paper (`palette[0]`) or the colour `colorField` returns there; the field's tone still decides which, so density and colour are independent. The rest of the palette is what the `paletteColor(x)` helper reads. Without it, the palette maps tone to colour as before.
- Changing `uniforms`, `palette`, `matrix`, `levels` or `speed` is cheap. Changing the `field` or `colorField` string recompiles, so keep it a module constant and drive variation through uniforms.
- `DitherShaderProps` is exported. A wrapper component usually takes `Omit<DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback">` plus its own props, and spreads the rest.

## Static fills

All server-safe and free after first paint.

### FillPattern (SVG)

```tsx
<svg viewBox="0 0 200 120">
  <defs>
    <FillPattern
      id={id}
      fill="gradient"
      color="blue"
      cell={3}
      ramp={{ edge: "bottom", at: 120, length: 90 }}
    />
  </defs>
  <rect x={0} y={30} width={200} height={90} fill={`url(#${id})`} />
</svg>
```

| Prop     | Type                                                                                            | Default    | Notes                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `id`     | `string`                                                                                        | required   | Use `useId()` so two instances never collide.                                             |
| `fill`   | `"gradient" \| "dotted" \| "hatched" \| "solid"`                                                | required   | `dotted`: a sparse lattice. `hatched`: diagonal lines.                                    |
| `color`  | `DitherColor`                                                                                   | `"ink"`    |                                                                                           |
| `cell`   | `number`                                                                                        | `3`        | In SVG user units. With a scaling `viewBox` the cells scale too.                          |
| `level`  | `number`                                                                                        | `1`        | Gradient only: coverage at the dense edge, or the even coverage without `ramp`.           |
| `floor`  | `number`                                                                                        | `0.0625`   | Gradient: coverage past the fade.                                                         |
| `matrix` | `DitherMatrix`                                                                                  | `"bayer4"` | Gradient only.                                                                            |
| `ramp`   | `{ edge: "top" \| "bottom" \| "left" \| "right"; at: number; length: number; extent?: number }` | none       | Gradient: densest at `edge`, located at coordinate `at`, fading over `length` user units. |

`dotted` and `hatched` have a fixed coverage (a quarter of the cells); vary their strength with `opacity` or the colour. `fill="gradient"` without `ramp` fills one even `level`, like `DitherPattern`.

`DitherPattern` is the older, simpler pattern: `<DitherPattern id level matrix? cell? color? background? />` fills one even `level`, with an optional `background` colour behind the ink. Prefer `FillPattern` unless you need `background`.

For exact pixel cells inside an SVG, give it a `viewBox` in CSS pixels that matches its rendered size (measure with a `ResizeObserver`), or keep the SVG at a fixed pixel size.

### fillStyle and ditherMaskStyle (DOM)

```tsx
<div className="relative h-2 overflow-hidden rounded-full">
  <div className="absolute inset-y-0 left-0" style={{ width: "62%", ...fillStyle("gradient", { color: "green", edge: "right", length: 40 }) }} />
</div>

<div className="bg-dither-ink absolute inset-0" style={ditherMaskStyle(0.25)} />
```

- `fillStyle(variant, { color?, cell?, edge?, length?, from?, to?, matrix? })` returns a background colour plus a tiled CSS mask. Gradient: dense at `edge` (default `"bottom"`), fading over `length` cells (default 24) from coverage `from` (1) to `to` (0.0625). `cell` is CSS px or any CSS length; default `var(--dither-cell)`.
- `ditherMaskStyle(level, { matrix?, cell? })` masks an element to one even coverage. Pair it with a background colour (`bg-dither-ink`, `bg-dither-blue`).
- Both mask the element's children too, so apply them to an empty layer and put content in a sibling.
- To animate density, cross-fade two layers with `opacity`. The mask itself does not transition.
- Lower level: `ditherMask(level, { matrix?, cell? })` returns a CSS `url()` for `mask-image`; `ditherPath(level, matrix?)` the SVG path of one tile; `ditherRamp({ edge, length, extent?, from, to, matrix? })` a ramp tile.

### Bloom

A soft glow in the fill's colour, `"off" | "low" | "high"`. `--dither-bloom` scales it per theme.

- `<BloomBox color="blue" bloom="low">…</BloomBox>` wraps DOM content in a drop-shadow glow that follows the dithered cells.
- `<BloomGroup bloom="low">{solid copies of shapes}</BloomGroup>` is an SVG group drawn as a blurred glow; render it before the patterned shapes.
- `bloomStyle(color, bloom)` returns `{ filter }` for any element.

## Colours

- `cssColor(color: DitherColor): string`: `"green"` → `var(--dither-color-green, <fallback>)`, `"--x"` → `var(--x)`, others unchanged. Use it for every inline colour.
- `DITHER_COLOR_NAMES`, `SERIES_COLORS` (distinct hues in order, for multi-series data), `seriesColor(color, index)`.
- `useDitherColors(ref, names?)`: resolves colours to `[r, g, b, a]` in [0, 1] and re-resolves on theme change; `null` before mount. Default names `["--dither-ink", "--dither-paper"]`.
- `resolveColor(color, el?)`: one-off resolution in the browser.
- Tailwind utilities from the tokens: `bg-dither-ink`, `text-dither-paper`, `bg-dither-blue`, `text-dither-green` and so on.

## Motion

- `useFrameLoop((time, delta) => { … }, { target?: ref, enabled?: true, fps?: 30, stillTime?: 0 })`: a rAF loop that runs only while `target` is on screen and the tab is visible. Under reduced motion or `enabled: false` it calls once with `(stillTime, 0)`. Returns `"running" | "paused" | "static"`. Use it for canvas or DOM animation you write yourself.
- `usePrefersReducedMotion()`, `useInView(ref, { rootMargin? })`, `useDocumentVisible()`.
- `MOTION`: `{ ease: "cubic-bezier(0.23, 1, 0.32, 1)", fast: 150, base: 240, slow: 600 }` (ms) for CSS transitions.

## Images

```ts
const out = ditherImage(context.getImageData(0, 0, w, h), {
  method: "atkinson", // "bayer4" | "bayer8" | "blue-noise" | "floyd-steinberg" | "atkinson" | "sierra-lite"
  palette: [
    [0.04, 0.04, 0.06],
    [0.55, 0.62, 1],
  ], // RGB in [0, 1], nearest colour wins
  threshold: 0.5,
});
context.putImageData(out, 0, 0);
```

Returns a new `ImageData`; the input is untouched. Draw the image at one pixel per cell (scale it down first), dither, then show the canvas scaled up with `image-rendering: pixelated`. Get theme colours for the palette from `useDitherColors`. Error-diffusion methods move dots everywhere when the input changes, so use them for still images and ordered methods for anything animated. Over about 512×512, run it in a Web Worker.

## Export

`import { toPNG, toSVG, toCSS, download, svgDataUrl } from "@/lib/dither/export"`. The skill installs it; if `lib/dither/export.ts` is missing, run `npx shadcn@latest add https://dithercn.dev/r/dither-export.json`.

- `toPNG(source: HTMLCanvasElement | PixelBuffer, { scale? }): Promise<Blob>`: crisp upscale by a whole number. Browser only.
- `toSVG(source: PixelBuffer | { width, height, indices }, { cell?, palette?, background? }): string`: merged runs, pure string.
- `toCSS({ level, matrix?, cell?, ink?, paper?, mode?: "background" | "mask", selector? })`: one CSS rule that tiles a dither, no JavaScript at runtime. `mode: "mask"` paints with `ink` and accepts CSS variables; `"background"` bakes a literal ink colour into the tile.
- `toCSS({ kind: "image", image, format?: "png" | "svg", selector? })`: a whole dither as a covering background.
- `download({ data, filename, type? })` saves a Blob or string.

To export what a `DitherShader` shows, compute the same tones on the CPU into a `PixelBuffer` and run `ditherImage` with an ordered method: the shader's WebGL canvas does not keep its pixels after drawing.


### skills/dithercn/references/theme.md

# Palettes and theme

## The tokens

`dither-tokens` adds these CSS variables, with separate values under `:root` (light) and `.dark`:

| Variable                                                                        | Default               | Meaning                                   |
| ------------------------------------------------------------------------------- | --------------------- | ----------------------------------------- |
| `--dither-ink`                                                                  | `var(--primary)`      | The main dot colour, palette name `"ink"` |
| `--dither-paper`                                                                | `var(--background)`   | The colour behind the dots                |
| `--dither-cell`                                                                 | `3px`                 | One cell in CSS pixels                    |
| `--dither-bloom`                                                                | `1` dark, `0.6` light | Bloom strength                            |
| `--dither-color-blue`, `-purple`, `-green`, `-pink`, `-orange`, `-red`, `-grey` | tuned per theme       | The named colours                         |

Tailwind gets `dither-ink`, `dither-paper` and one utility per named colour (`bg-dither-green`, `text-dither-orange`).

## Choosing colours

- Use the names: `palette={["--dither-paper", "blue"]}`, `color="green"`. They are tuned to read on both black and white, so the dither follows light and dark with no extra work.
- Any CSS colour works where a `DitherColor` is accepted: `"--chart-2"`, `"var(--accent)"`, `"oklch(0.72 0.15 272)"`. Prefer variables; literal colours do not change with the theme.
- `"transparent"` as `palette[0]` lets whatever is behind the shader show through the paper cells. Use it when the dither sits on an image, a gradient or a card colour you don't control.
- Inside a card, set paper to the card colour so the dither blends: `palette={["--card", "ink"]}`, or set `--dither-paper: var(--card)` on the card.

## Palettes of more than two colours

The palette runs from tone 0 to tone 1, and each cell dithers between the two neighbouring colours:

```tsx
palette={["--dither-paper", "purple", "blue", "--dither-ink"]}
```

Order the colours by how strongly they stand out against the paper, from weakest to strongest, or the ramp jumps back and forth. A ramp is for colours that build in strength, like a glow from deep blue to white. A ramp of unrelated hues reads as noise, because neighbouring tones take unrelated colours. For many hues side by side, use the next section.

The field's tone snaps to `levels` steps before it is dithered, so a tone meant to be exactly one of the colours can land just beside it and pick up stray dots of its neighbour. Set `levels` so every stop is a step: `levels - 1` a multiple of `colours - 1`. Three colours: `levels={17}` (the bayer4 default already works). Four colours: `levels={13}` or `levels={19}`. Five colours: `levels={17}`.

## Any number of hues

The palette maps the field's tone to a colour, so in a palette of several hues the tone sets both the dot density and the colour. That suits ramps (a glow from deep blue to white), but it can't draw a red line and a blue line at the same strength, or a spectrum that runs along a line.

When the user asks for a rainbow, a spectrum, an RGB effect, or a different colour per line or shape, add a `colorField`: a second GLSL function that returns the dots' colour per cell, while `field` keeps deciding where the dots go. One shader, any colours, glows still dithered. See [fields.md](fields.md#colour) for the function, the `spectrum` and `paletteColor` helpers and building blocks, and [recipes.md](recipes.md#many-hues-a-spectrum-of-lines) for a complete component.

```tsx
<DitherShader
  field={FIELD} // where the dots go
  colorField={COLOR_FIELD} // what colour they are, e.g. return spectrum(uv.x);
  palette={["--background", "--foreground"]} // paper, then the colours paletteColor() reads
  className="absolute inset-0"
/>
```

Colour every shape in the scene from the one `colorField`: work out which shape a cell belongs to (a shared helper in the `field` string), then return that shape's colour, for example a hue that runs around a ring, a spectrum across a beam's thickness, and a hue along the lines. Don't run one shader per colour: each takes a WebGL context, and at most 8 run at once.

If the colour has to come from outside the shader (an image, a CSS gradient you already have, an animated SVG), the other way still works: put that layer under the shader and use `palette={["--background", "transparent"]}`, so tone 0 paints the background and tone 1 shows the layer. Give each shape its own layer positioned over it, a little larger than the shape and its glow.

A palette kept in a constant needs `as const`, because `palette` takes a tuple of at least two colours: `const PALETTE = ["#000", "transparent"] as const;`. Inline arrays work as they are.

## Light and dark

The tokens switch on a `.dark` class (shadcn's convention). Theme switches that change the class or style on `<html>` (next-themes and most others) make every shader re-read its colours and redraw. SVG and CSS fills use `var()` and follow instantly.

If the app has no theme switcher, nothing adds `.dark`, so the dark values never apply, even when the operating system is in dark mode. Look for `next-themes` or a `dark` class in the root layout. Without one, ask before adding next-themes (`<ThemeProvider attribute="class" defaultTheme="system" enableSystem>` around the body, `suppressHydrationWarning` on `<html>`); to test dark mode meanwhile, add the class by hand in the browser: `document.documentElement.classList.add("dark")`.

Check both themes. Common fixes:

- Ink too heavy in light mode: lower the peak tone, or use a lighter named colour.
- Glow invisible in light mode: light paper needs a darker ink. `"ink"` and the named colours already flip; literal colours don't.
- A section that is always dark: `className="dark"` on its wrapper.

## Retinting a section

Variables cascade. Set them on a wrapper to retint everything inside:

```tsx
<section style={{ "--dither-ink": "var(--chart-2)" } as React.CSSProperties}>
  …
</section>
```

## Contrast

Ink and paper need a clear difference for the pattern to read. For anything that carries information (charts, meters, status), aim for about 4.5:1 between them. Quiet backgrounds can go lower; text placed over a dither still needs 4.5:1 against the densest dots behind it.


### skills/dithercn/references/recipes.md

# Recipes

Complete components that work as written. Adapt them: change the field, the props, the colours. Imports assume the `@/lib/dither` alias.

## A shader background with props

The shape every dithered background follows: typed props become uniforms, the field is a constant, and the fallback resembles the dither.

```tsx
"use client";

import { cssColor, DEFAULT_PALETTE, DitherShader } from "@/lib/dither";
import type { DitherShaderProps } from "@/lib/dither";

const FIELD = `
float field(vec2 uv, vec2 res, float t) {
  float aspect = res.x / res.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec2 focus = vec2(driftFocus.x * aspect, 1.0 - driftFocus.y);
  float light = exp(-dot(p - focus, p - focus) * driftTightness);
  float clouds = fbm(p * driftScale + vec2(t * 0.03, -t * 0.015));
  return driftIntensity * light * mix(0.55, 1.15, clouds);
}
`;

export type DriftGlowProps = Omit<
  DitherShaderProps,
  "field" | "uniforms" | "fallback"
> & {
  /** Where the light sits, from the top left, 0 to 1. Default [0.5, 0]. */
  focus?: readonly [number, number];
  /** Peak tone, 0 to 1. Default 0.8. */
  intensity?: number;
  /** Cloud size; bigger numbers make smaller clouds. Default 2.5. */
  scale?: number;
  /** How tightly the light gathers. Default 3. */
  tightness?: number;
};

export const DriftGlow = ({
  focus = [0.5, 0],
  intensity = 0.8,
  scale = 2.5,
  tightness = 3,
  palette = DEFAULT_PALETTE,
  matrix = "bayer8",
  ...props
}: DriftGlowProps) => (
  <DitherShader
    {...props}
    field={FIELD}
    palette={palette}
    matrix={matrix}
    stillTime={6}
    uniforms={{
      driftFocus: focus,
      driftIntensity: intensity,
      driftScale: scale,
      driftTightness: tightness,
    }}
    fallback={
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: cssColor(palette[0]),
          backgroundImage: `radial-gradient(ellipse at ${focus[0] * 100}% ${focus[1] * 100}%, color-mix(in oklch, ${cssColor(palette.at(-1) ?? palette[1])} 45%, transparent), transparent 70%)`,
        }}
      />
    }
  />
);
```

Use it:

```tsx
<section className="relative isolate overflow-hidden rounded-3xl border">
  <DriftGlow
    className="absolute inset-0 -z-10"
    palette={["--dither-paper", "blue"]}
  />
  <div className="px-8 py-28 text-center">…</div>
</section>
```

## A hero that clears its headline

A full-bleed field behind a headline, with a rounded box cleared around the text block. The page measures the text and passes its box to the field, so the clearing fits the copy at every width, and a phone gets the same margin as a desktop. Swap the contour lines for any field: the clearing is the `d`, `dist` and `clear` lines of `field`.

```tsx
"use client";

import { useEffect, useRef, useState } from "react";

import { DitherShader } from "@/lib/dither";

const FIELD = `
float heroHeight(vec2 p) {
  return 0.5 + 0.35 * snoise(p * 0.9) + 0.15 * snoise(p * 2.1);
}

float heroContour(float h, float hx, float hy, float count, float width) {
  float offset = abs(fract(h * count + 0.5) - 0.5);
  float perCell = max(length(vec2(hx - h, hy - h)) * count, 1e-4);
  float line = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.5, offset / perCell);
  return line * (1.0 - smoothstep(0.06, 0.1, offset));
}

float field(vec2 uv, vec2 res, float t) {
  vec2 p = vec2(uv.x * res.x / res.y, uv.y) * heroScale + vec2(t * 0.012, t * 0.005);
  float step1 = heroScale / res.y;
  float h = heroHeight(p);
  float lines = heroContour(h, heroHeight(p + vec2(step1, 0.0)), heroHeight(p + vec2(0.0, step1)), 9.0, 1.5);

  // Distance in cells from the rounded box around the text: 0 inside, ink
  // returns over heroFeather cells outside it.
  vec2 d = abs((uv - heroBox.xy) * res) - heroBox.zw * res + heroRadius;
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - heroRadius;
  float clear = smoothstep(0.0, heroFeather, dist);
  // Thin out towards the bottom edge so the next section starts clean.
  return 0.85 * lines * clear * smoothstep(0.0, 0.3, uv.y);
}
`;

type Box = readonly [number, number, number, number];

/**
 * The text block's box inside the section, as the field reads it: centre
 * in uv (0 to 1, y up) and half width and height as a fraction of the
 * section, padded by `pad` CSS pixels.
 */
const useClearBox = (
  section: React.RefObject<HTMLElement | null>,
  text: React.RefObject<HTMLElement | null>,
  pad = 24
): Box => {
  const [box, setBox] = useState<Box>([0.5, 0.5, 0, 0]);
  useEffect(() => {
    const host = section.current;
    const block = text.current;
    if (!(host && block)) {
      return;
    }
    const measure = () => {
      const s = host.getBoundingClientRect();
      const r = block.getBoundingClientRect();
      if (s.width === 0 || s.height === 0) {
        return;
      }
      setBox([
        (r.left - s.left + r.width / 2) / s.width,
        1 - (r.top - s.top + r.height / 2) / s.height,
        (r.width / 2 + pad) / s.width,
        (r.height / 2 + pad) / s.height,
      ]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(block);
    return () => observer.disconnect();
  }, [section, text, pad]);
  return box;
};

export const ContourHero = ({ children }: { children: React.ReactNode }) => {
  const section = useRef<HTMLElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const box = useClearBox(section, text);
  return (
    <section
      ref={section}
      className="relative isolate flex min-h-[640px] items-center overflow-hidden"
    >
      <DitherShader
        className="absolute inset-0 -z-10"
        field={FIELD}
        palette={["--dither-paper", "--dither-ink"]}
        stillTime={8}
        uniforms={{
          heroBox: box,
          heroFeather: 10,
          heroRadius: 8,
          heroScale: 1.5,
        }}
        fallback={<div className="absolute inset-0 bg-dither-paper" />}
      />
      <div ref={text} className="mx-auto w-fit max-w-2xl px-6 text-center">
        {children}
      </div>
    </section>
  );
};
```

- Measure the element that holds the text, sized to it (`w-fit`), not a full-width wrapper, or the box clears the whole row.
- `pad` is CSS pixels of quiet ground around the text; `heroFeather` is how many cells the ink takes to return. 24px and 10 cells read as a deliberate margin, not a hole.
- Every value is relative to the section, so cell size and device pixel ratio don't matter.
- More than one block to clear (a headline and a screenshot): pass a second box uniform and multiply the two `smoothstep`s.

## Many hues: a spectrum of lines

Wavy lines with a dithered glow, each carrying a rainbow that runs along it and drifts. `field` draws only the shape; `colorField` colours the dots. A helper in the field string finds the nearest line, and both functions call it. See [fields.md](fields.md#colour) for the colour building blocks.

```tsx
"use client";

import { DitherShader } from "@/lib/dither";
import type { DitherShaderProps } from "@/lib/dither";

// Shared by both functions: the nearest line to this cell, as
// (distance in line widths, line index).
const LINES = `
vec2 spectrumNearest(vec2 uv, vec2 res, float t) {
  float x = uv.x * res.x / res.y;
  vec2 best = vec2(1e4, 0.0);
  for (int i = 0; i < 9; i++) {
    if (float(i) >= spectrumLines) break;
    float k = float(i);
    float base = 0.18 + 0.64 * k / max(spectrumLines - 1.0, 1.0);
    float y = base
      + 0.035 * sin(x * 2.4 + t * 0.5 + k * 0.9)
      + 0.015 * sin(x * 5.3 - t * 0.35 + k * 1.7);
    float d = abs(uv.y - y) * res.y / spectrumWidth;
    if (d < best.x) best = vec2(d, k);
  }
  return best;
}
`;

// Where the dots go: a thin core and a soft glow around each line.
const FIELD = `${LINES}
float field(vec2 uv, vec2 res, float t) {
  float d = spectrumNearest(uv, res, t).x;
  return exp(-d * d) + 0.35 * exp(-d * 0.6);
}
`;

// What colour they are: a rainbow that runs along each line and drifts,
// shifted a little per line. Mixing in the theme's ink keeps it readable
// on white as well as black.
const COLOR_FIELD = `
vec3 colorField(vec2 uv, vec2 res, float t) {
  float k = spectrumNearest(uv, res, t).y;
  vec3 hue = spectrum(uv.x * 0.75 + k * 0.06 - t * 0.03);
  return mix(hue, paletteColor(0.0).rgb, 0.2);
}
`;

type SpectrumLinesProps = Omit<
  DitherShaderProps,
  "field" | "colorField" | "uniforms"
> & {
  /** How many lines, from 1 to 9. */
  lines?: number;
  /** Line thickness in cells; the glow spreads a few times wider. */
  width?: number;
};

export const SpectrumLines = ({
  lines = 7,
  width = 1.2,
  palette = ["--background", "--foreground"],
  ...props
}: SpectrumLinesProps) => (
  <DitherShader
    {...props}
    field={FIELD}
    colorField={COLOR_FIELD}
    palette={palette}
    stillTime={3}
    uniforms={{ spectrumLines: lines, spectrumWidth: width }}
  />
);
```

Use it like any background: `<SpectrumLines className="absolute inset-0" />` inside a positioned parent, with content in a sibling above it. To change the colouring, edit only `colorField`: `spectrum(k / spectrumLines)` gives one solid hue per line, `paletteColor(uv.x).rgb` runs through the theme's colours. To bend the lines into another shape (converging on a point, wrapping a ring), change `y` in the helper and keep the rest.

## An SVG chart fill

Static, server-renderable, sharp. The track uses a sparse fill and the data a dense ramp.

```tsx
import { FillPattern } from "@/lib/dither";
import type { DitherColor } from "@/lib/dither";

export type DitherBarsProps = {
  values: readonly number[];
  label: string;
  color?: DitherColor;
  /** Unique on the page; used for the pattern ids. */
  id: string;
};

const WIDTH = 240;
const HEIGHT = 96;

export const DitherBars = ({
  values,
  label,
  color = "ink",
  id,
}: DitherBarsProps) => {
  const max = Math.max(1, ...values);
  const step = WIDTH / values.length;
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="h-24 w-full"
      role="img"
      aria-label={label}
    >
      <defs>
        <FillPattern
          id={`${id}-bar`}
          fill="gradient"
          color={color}
          ramp={{ edge: "bottom", at: HEIGHT, length: HEIGHT }}
        />
        <FillPattern id={`${id}-track`} fill="dotted" color="grey" />
      </defs>
      {values.map((value, index) => {
        const height = (value / max) * HEIGHT;
        const x = index * step + 2;
        return (
          <g key={x}>
            <rect
              x={x}
              y={0}
              width={step - 4}
              height={HEIGHT}
              fill={`url(#${id}-track)`}
              opacity={0.5}
            />
            <rect
              x={x}
              y={HEIGHT - height}
              width={step - 4}
              height={height}
              fill={`url(#${id}-bar)`}
            />
          </g>
        );
      })}
    </svg>
  );
};
```

The bar's ramp is anchored to the bottom of the chart (`at: HEIGHT`), so every bar is densest at its base and taller bars thin out towards their tops. To make each bar densest at its own top instead, give each one its own pattern: `<pattern id={`${id}-b${index}`} href={`#${id}-bar`} y={top} />` after a ramp with `edge: "top", at: 0`.

## A DOM progress bar

```tsx
import { fillStyle } from "@/lib/dither";
import type { DitherColor } from "@/lib/dither";

export const DitherProgress = ({
  value,
  label,
  color = "ink",
}: {
  value: number;
  label: string;
  color?: DitherColor;
}) => {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative h-3 overflow-hidden rounded-sm"
    >
      <div
        className="absolute inset-0 opacity-40"
        style={fillStyle("dotted", { color: "grey" })}
      />
      <div
        className="absolute inset-y-0 left-0 transition-[width] duration-500 motion-reduce:transition-none"
        style={{
          width: `${percent}%`,
          ...fillStyle("gradient", {
            color,
            edge: "right",
            length: 48,
            to: 0.25,
          }),
        }}
      />
    </div>
  );
};
```

## A dithered photo

```tsx
"use client";

import { useEffect, useRef } from "react";

import { ditherImage, useDitherColors } from "@/lib/dither";

/** Draws `src` at one pixel per cell, dithered to the theme's paper and ink. */
export const DitheredPhoto = ({
  src,
  alt,
  cell = 3,
}: {
  src: string;
  alt: string;
  cell?: number;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colors = useDitherColors(canvasRef); // [ink, paper]

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !colors) {
      return;
    }
    const [ink, paper] = colors;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const width = Math.round(canvas.clientWidth / cell);
      const height = Math.round((width * image.height) / image.width);
      canvas.width = width;
      canvas.height = height;
      context.drawImage(image, 0, 0, width, height);
      const dithered = ditherImage(context.getImageData(0, 0, width, height), {
        method: "atkinson",
        palette: [paper, ink],
      });
      context.putImageData(dithered, 0, 0);
    };
    image.src = src;
  }, [src, cell, colors]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      className="w-full [image-rendering:pixelated]"
    />
  );
};
```

Each pixel takes the nearest palette colour, so the order of the palette doesn't matter: with dark paper and light ink, dark pixels land on paper. For a negative, invert the pixels before dithering (`255 - value` on each of the red, green and blue bytes).

## A CSS-only band

```tsx
import { toCSS } from "@/lib/dither/export";

const BANDS = [0.5, 0.25, 0.125, 0.0625] as const;
const css = BANDS.map((level, index) =>
  toCSS({
    level,
    cell: 4,
    ink: "--dither-ink",
    mode: "mask",
    selector: `.fade-band-${index}`,
  })
).join("\n");

export const DitherFadeBand = () => (
  <div aria-hidden="true" className="flex h-24 flex-col">
    <style>{css}</style>
    {BANDS.map((level, index) => (
      <div key={level} className={`fade-band-${index} flex-1`} />
    ))}
  </div>
);
```

No JavaScript runs for it in the browser; the rules are plain CSS masks that follow the theme.


### skills/dithercn/references/fields.md

# Writing a field

A field is the one GLSL function you write for `DitherShader`. It returns a tone for one cell; the engine snaps it to `levels`, compares it with the matrix threshold for that cell, and paints the matching palette colour.

```glsl
float field(vec2 uv, vec2 res, float t) {
  // uv:  the cell centre, 0 to 1 on both axes, (0, 0) bottom left, y up
  // res: the canvas size in cells (columns, rows)
  // t:   seconds of motion, already multiplied by `speed`; stillTime under reduced motion or when motion starts off; held where it was when animate turns false
  return uv.y; // 0 = paper (palette[0]), 1 = ink (palette[last])
}
```

The return value is clamped to [0, 1]. With a palette of more than two colours, the tone spreads across them: with four colours, 0.5 sits between the second and third. On its own, the tone sets both the dot density and the colour. To colour the dots independently (a rainbow, a hue per shape, colour that moves), add a `colorField`: see [Colour](#colour) below.

## The rules of the language

- WebGL 1, GLSL ES 1.00. Every literal used as a float needs a decimal point: `2.0`, not `2`. `int` and `float` never mix without a cast: `float(i)`.
- Loops need constant bounds: `for (int i = 0; i < 5; i++)`. Break early with `if (float(i) >= count) break;` when the count is a uniform.
- No arrays in uniforms. Pass up to four numbers per uniform (`vec4`) and use several uniforms.
- Write helpers above `field` in the same string. Give them a prefix from your component (`topoHeight`, `meterArc`) so they never collide with another field's names.
- Reserved: uniforms starting with `u_`, helpers starting with `dither_`, and the names `field`, `colorField`, `main`, `hash21`, `snoise`, `fbm`, `spectrum`, `paletteColor`.
- GLSL ES 1.00 keeps more words than it uses, and none of them compile as names: `asm`, `cast`, `class`, `default`, `double`, `enum`, `extern`, `external`, `fixed`, `flat`, `goto`, `half`, `inline`, `input`, `interface`, `long`, `namespace`, `noinline`, `output`, `packed`, `public`, `short`, `sizeof`, `static`, `superp`, `switch`, `template`, `this`, `typedef`, `union`, `unsigned`, `using`, `volatile`, the vector types `hvec2` to `hvec4`, `dvec2` to `dvec4` and `fvec2` to `fvec4`, and the sampler types `sampler1D`, `sampler3D`, `sampler1DShadow`, `sampler2DShadow`, `sampler2DRect`, `sampler3DRect` and `sampler2DRectShadow`. Names starting with `gl_`, `webgl_` or `_webgl_`, or containing `__`, are reserved too. Built-in function names (`dot`, `step`, `mix`, `length`, `distance`, `smoothstep`, `noise`) can't be reused for variables either. Prefixed names (`topoHalf`, `waveStep`) avoid all of them.
- A broken field logs `[dither-core] shader failed to compile` with the line and the error, and the component stays on its fallback. Read that log, fix the GLSL, reload.

## Built-in helpers

Available in every field without declaring them:

| Helper                       | Returns                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `float hash21(vec2 p)`       | A stable pseudo-random value in [0, 1). `hash21(floor(p))` gives one value per grid square.                                   |
| `float snoise(vec2 p)`       | 2D simplex noise in [-1, 1], feature size about 1 unit of `p`.                                                                |
| `float fbm(vec2 p)`          | Four octaves of simplex noise, in [0, 1], mean 0.5. Soft, cloudy, natural.                                                    |
| `vec3 spectrum(float h)`     | A saturated rainbow: 0 red, then yellow, green, cyan, blue, magenta, and red again at 1. Wraps, so `h` can grow with time.    |
| `vec4 paletteColor(float x)` | The palette's ink colours (every entry after `palette[0]`) as a smooth ramp from 0 to 1. Theme colours inside a `colorField`. |

## Uniforms

Pass anything the user should control as a uniform, never by rebuilding the string:

```tsx
<DitherShader
  field={FIELD}
  uniforms={{ topoScale: scale, topoLines: lines, topoFocus: [0.7, 0.4] }}
/>
```

`topoScale` becomes `uniform float topoScale;`, `topoFocus` becomes `uniform vec2 topoFocus;`. They are declared for you; declaring them yourself is a compile error. Names are GLSL identifiers and must not start with `u_`. Prefix them like helpers.

## Coordinates

Most shapes need square units. Start every field that measures distance with:

```glsl
float aspect = res.x / res.y;
vec2 p = vec2(uv.x * aspect, uv.y);         // x 0..aspect, y 0..1, square units
vec2 c = (uv - 0.5) * vec2(aspect, 1.0);    // centred: (0, 0) in the middle, y -0.5..0.5
```

A point given from the top left, as CSS does (`[x, y]` with y down), converts with `vec2(x * aspect, 1.0 - y)`.

To scale a pattern in screen terms, multiply `p` (bigger number, smaller features). To keep a pattern the same size in pixels whatever the box size, use `uv * res / 40.0` (one unit per 40 cells).

Rotate: `vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * c;`

## Building blocks

Each snippet returns a tone in [0, 1] or a helper value. Combine with `max` (union), `min` (intersection), `*` (mask one by another), `mix` (blend), and `+` then `clamp`.

### Gradients

```glsl
float linear = uv.y;                                       // bottom to top
float angled = clamp(dot(uv - 0.5, vec2(cos(a), sin(a))) + 0.5, 0.0, 1.0);
float radial = 1.0 - smoothstep(0.0, 0.6, length(c));      // centre glow, 0.6 is the radius
float glow = exp(-dot(c, c) * 8.0);                        // soft gaussian light, larger number = tighter
float edgeFade = smoothstep(0.0, 0.35, uv.y);              // dissolve towards the bottom edge
```

### Noise and texture

```glsl
float clouds = fbm(p * 3.0 + vec2(t * 0.04, 0.0));         // drifting clouds
float grain = hash21(floor(uv * res));                     // per-cell noise, use with care: it flickers if t is added
float ridges = 1.0 - abs(snoise(p * 2.5));                 // sharp ridges
float warped = fbm(p * 2.0 + 0.6 * vec2(fbm(p * 1.5 + t * 0.03), fbm(p * 1.5 - t * 0.02)));
```

### Lines and contours

The trick for thin lines: measure the distance to the line in cells, then turn it into a tone that is 1 on the line and 0 a cell or two away. Distances in cells keep lines the same thickness at any box size.

Lines need a smooth source. `fbm`'s fine octaves wiggle faster than a line is wide, so contours of raw `fbm` at a high scale break into dots. Use one or two low-frequency `snoise` layers (`0.5 + 0.35 * snoise(p * 0.9) + 0.15 * snoise(p * 2.1)`), or `fbm` at a small scale (`fbm(p * 1.2)`), and add detail by warping the coordinates rather than the height.

```glsl
// Contour lines of a height function. `count` lines across the 0..1 height range,
// each about `width` cells wide. hx and hy are the height one cell to the right
// and one cell up, so the line keeps its width where the slope changes.
float contourLine(float h, float hx, float hy, float count, float width) {
  float v = h * count;
  float offset = abs(fract(v + 0.5) - 0.5); // distance to the nearest line, in contour steps
  float perCell = max(length(vec2(hx - h, hy - h)) * count, 1e-4);
  float d = offset / perCell; // the same distance, in cells
  float line = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.5, d);
  // On flat ground the slope is near zero and a line would spread into a blob:
  // only cells within a tenth of a step of the line can ink.
  return line * (1.0 - smoothstep(0.06, 0.1, offset));
}

// In the field, with p in square units (one cell is 1.0 / res.y on both axes):
//   float h  = myHeight(p);
//   float hx = myHeight(p + vec2(1.0 / res.y, 0.0));
//   float hy = myHeight(p + vec2(0.0, 1.0 / res.y));
//   float lines = contourLine(h, hx, hy, 12.0, 1.5);
// floor(h * count + 0.5) is the index of the nearest line, for emphasising every fifth.
```

Simpler lines:

```glsl
float stripes = 0.5 + 0.5 * sin(p.x * 40.0);                          // soft bands
float grid = max(1.0 - smoothstep(0.0, 1.5, abs(fract(uv.x * res.x / 24.0 + 0.5) - 0.5) * 24.0),
                 1.0 - smoothstep(0.0, 1.5, abs(fract(uv.y * res.y / 24.0 + 0.5) - 0.5) * 24.0)); // 1-cell lines every 24 cells
float ring = 1.0 - smoothstep(0.0, 2.0 / res.y, abs(length(c) - 0.3)); // a circle of radius 0.3, about 2 cells wide
```

### Shapes

```glsl
float disc = 1.0 - smoothstep(r - 0.01, r + 0.01, length(c));
float box = 1.0 - smoothstep(0.0, 0.01, max(abs(c.x) - halfW, abs(c.y) - halfH));
// An arc from angle 0 at the top, clockwise, covering `amount` of the circle (0 to 1).
float arcAngle = fract(atan(c.x, c.y) / 6.2831853);    // 0 at 12 o'clock, clockwise to 1
float arc = step(arcAngle, amount) * (1.0 - smoothstep(0.0, 2.0 / res.y, abs(length(c) - radius) - thickness * 0.5));
```

### Shading a shape

A flat 1.0 inside a shape reads as a solid block. Give it depth so the dither shows:

```glsl
float shaded = disc * mix(0.35, 1.0, smoothstep(-0.3, 0.3, c.y + c.x * 0.4)); // lit from the top right
float rim = disc * smoothstep(r * 0.6, r, length(c));                          // denser at the edge
```

## Motion

- Drift a pattern by adding `t * speed` to its coordinates: `fbm(p * 3.0 + vec2(t * 0.04, t * 0.01))`. Speeds of 0.01 to 0.08 units per second read as calm.
- Pulse with `sin(t * 0.5)`, kept small: `1.0 + 0.05 * sin(t * 0.4)`.
- Ordered dithering is stable: a cell only changes when its tone crosses its threshold, so slow fields animate calmly. Avoid `hash21` of anything with `t` in it; it flickers every frame.
- `stillTime` sets the frame shown under reduced motion. Pick one where the shapes look composed, often a few seconds in.

## Tuning the look

- Too dark or too busy behind text: multiply the tone (`* 0.6`) or fade it under the text area with `smoothstep` on `uv`.
- Banded and posterised on purpose: `levels={4}` to `levels={6}`.
- Smoother gradients: `matrix="bayer8"`, or `"blue-noise"` for large soft fields.
- Bigger dots for a bolder look: `cell={4}` to `cell={6}`. Fine grain: 2 to 3.
- A shape that is solid ink: lower its peak tone to 0.7 to 0.9 so the dither pattern shows inside it, or shade it.

## Colour

`colorField` is an optional second function, passed as its own prop. It returns the colour of the dots in a cell; `field` still decides whether a cell has a dot. Cells without a dot are paper, `palette[0]`.

```tsx
const FIELD = `
float field(vec2 uv, vec2 res, float t) {
  vec2 c = (uv - 0.5) * vec2(res.x / res.y, 1.0);
  float ring = abs(length(c) - 0.3);
  return exp(-ring * ring * 900.0); // a thin glowing ring
}
`;

const COLOR_FIELD = `
vec3 colorField(vec2 uv, vec2 res, float t) {
  vec2 c = (uv - 0.5) * vec2(res.x / res.y, 1.0);
  return spectrum(atan(c.y, c.x) / 6.28318 + t * 0.05); // hue runs around it
}
`;

<DitherShader
  field={FIELD}
  colorField={COLOR_FIELD}
  palette={["--background", "--foreground"]}
  className="absolute inset-0"
/>;
```

- Same arguments as `field`, and the same uniforms. Return `vec3` RGB or `vec4` RGBA in [0, 1]; alpha below 1 lets the page show through the dots.
- `field` and `colorField` compile into one shader, `field` first. When both need the same geometry (which line is nearest, which shape a cell is in), write it as a helper and call it from both. Define it in the `field` string, or prepend the same helpers string to both: the engine keeps one copy of a definition that appears word for word in both. Two different definitions with the same name fail with `function already has a body`.
- Glows still work: a soft tone gives sparse dots, and each dot takes the colour, so a coloured glow fades out in dots rather than in a darker colour.
- Without `colorField`, nothing changes: the palette maps tone to colour.
- If TypeScript says `Property 'colorField' does not exist`, the project's engine predates it. Update it as SKILL.md's first step shows; never work around it with a palette of hues.

Building blocks, each the body of a `colorField`:

| Colour                                          | GLSL                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Rainbow across the box                          | `return spectrum(uv.x);`                                                                              |
| Rainbow along a line or beam, drifting          | `return spectrum(uv.x * 0.8 - t * 0.05);`                                                             |
| Rainbow across a beam's thickness (stripes)     | `return spectrum((uv.y - beamY) * res.y / beamCells);`                                                |
| Hue around a centre (a ring, a lens, a dial)    | `vec2 c = (uv - centre) * vec2(res.x / res.y, 1.0); return spectrum(atan(c.y, c.x) / 6.28318);`       |
| One hue per shape                               | `return spectrum(shapeIndex / shapeCount);` with the index from a shared helper                       |
| Theme colours along x, following light and dark | `return paletteColor(uv.x);` with `palette={["--background", "--chart-1", "--chart-2", "--chart-3"]}` |
| A hue that fades out instead of thinning        | `return vec4(spectrum(uv.x), smoothstep(0.0, 0.3, uv.y));`                                            |

`spectrum` is fully saturated, which glows on black and goes thin on white: yellow and cyan nearly vanish. Mix in some of the theme's ink to keep it readable in both modes, `mix(spectrum(h), paletteColor(0.0).rgb, 0.2)` with `palette={["--background", "--foreground"]}`, or darken it for light-only pages.


### skills/dithercn/references/quality.md

# Quality checks

Run every check before calling a dither done. Each is something you can see or measure.

## Looks

- The dither pattern is visible: individual cells read at 100% zoom. A screenshot of flat colour means the tone sits at 0 or 1 everywhere; check the field's range.
- Shapes are round where they should be (aspect corrected) and lines keep one width across the box.
- Text over the dither has 4.5:1 contrast against the densest dots behind it.
- The box has the intended size at 1440px and 390px wide, with no horizontal scroll at 390px.
- Light and dark mode both look intentional, not one tuned and one washed out. Dark mode comes from the `.dark` class, not the media query, so toggle the class to check it (see theme.md).

## Motion and accessibility

- With `prefers-reduced-motion: reduce`, the shader root has `data-state="static"` and shows a finished frame (`stillTime`). CSS transitions you add use `motion-safe:` or `motion-reduce:transition-none`. To check it, emulate the setting: `agent-browser set media dark reduced-motion`, Playwright `page.emulateMedia({ reducedMotion: "reduce" })`, or DevTools Rendering → prefers-reduced-motion.
- Decorative dithers are hidden from assistive tech. `DitherShader` sets `aria-hidden` by default; decorative SVGs get `aria-hidden="true"`.
- Data visuals have an accessible name with the value (`role="img"` and `aria-label="Storage: 72% used"`, or `role="meter"` with `aria-valuenow`), and the value is visible as text.
- Nothing flashes more than three times a second. Avoid per-frame random noise.

## Performance

- At most 8 `DitherShader`s are live at a time. For grids of thumbnails or many small pieces, use SVG or CSS fills.
- The `field` string is a module-level constant; options go through `uniforms`.
- Keep fields cheap: `fbm` is four noise calls. A field calling it a dozen times per cell, or with long loops, can drop frames on a phone. Sample a height function three times for contours, not thirty.
- Images are dithered at display size, one pixel per cell, never at full camera resolution.

## Console

- No `[dither-core] shader failed to compile` or `uniform … skipped` errors.
- No hydration warnings: client-only values (theme colours, sizes) are read in effects or hooks, not during render.

## Checking `data-state` in a browser

```js
[...document.querySelectorAll(".group\\/dither")].map((el) => el.dataset.state);
// "running" on screen, "static" under reduced motion, "paused" offscreen, "fallback" when nothing drew
```


### skills/dithercn/references/placement.md

# Putting a dither on a page

## Layering

A `DitherShader` fills its nearest positioned ancestor. Content goes in a sibling, above it:

```tsx
<section className="relative isolate overflow-hidden">
  <TopoBackground className="absolute inset-0 -z-10" />
  <div className="relative mx-auto max-w-3xl px-6 py-32">…</div>
</section>
```

- `isolate` on the section keeps `-z-10` inside it, so the dither never slips behind the page background.
- The section needs height from its content or a `min-h-*`. The shader takes the size it is given; zero height draws nothing.
- Round corners and borders go on the section with `overflow-hidden`, so the canvas is clipped to them.
- The shader ignores the pointer (`pointer-events-none`), so links and buttons above it stay clickable.

## Landing pages

Read [landing-pages.md](landing-pages.md) first: it covers what the page is about and how it is composed. These are the placements.

- **Hero:** a full-bleed background behind the headline. Clear the area under the text (tone 0 for lines and sparse patterns, 0.2 or less for soft fills) and let the dither peak towards the edges or a corner. Fade it out at the bottom with `smoothstep` on `uv.y` so the next section starts clean.
- **Clearing space for text:** measure the text block and clear a rounded box around it, with the box passed to the field as a uniform. [recipes.md](recipes.md#a-hero-that-clears-its-headline) has the complete component. Measured this way the clearing fits the copy on a wide desktop and on a phone alike; an ellipse in `uv` is too big on one and too small on the other, and clips the corners of a text block.
- **Section break:** a band 80 to 160px tall between sections, a dithered gradient from ink at one edge to paper at the other.
- **Feature card:** a small shader or a `fillStyle("gradient")` layer behind a card's top half, under the icon and title.
- **Dark plate:** a hero that is always dark wraps the section in `className="dark"` so `--dither-ink` and `--dither-paper` take the dark values there, whatever the site theme.
- **Behind a big number or headline:** a glow centred on the text. Real text stays HTML on top; never draw text into the field.

## Dashboards

- **Cards and tiles:** charts, meters and gauges are usually static SVG with `FillPattern`. They render on the server, cost nothing after paint and stay sharp. Use a shader in a card only for an ambient glow or a live status surface.
- **Data first:** a meter or chart needs a readable label and value as HTML text, and an accessible name on the SVG (`role="img"` plus `aria-label` with the value, or `role="meter"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax`).
- **Track and fill:** draw the empty part of a meter or bar with a sparse fill (`level` 0.0625 to 0.125, or `fill="dotted"`) and the value with a dense one, so the empty track is still visible.
- **Many on one page:** prefer SVG and CSS fills. At most 8 shaders hold a WebGL context at once. A shader scrolling onto the screen takes the context of one that has scrolled away; if more than 8 are on screen together, the extras show their fallback until one frees up.
- **Colour meaning:** status colours from the palette (`"green"`, `"orange"`, `"red"`) map to good, warning and critical. Pair colour with a label or icon so it never carries meaning alone.

## Sizing cells

`--dither-cell` sets the grain for the whole page (3px by default). Override it on a wrapper for one section (`style={{ "--dither-cell": "4px" }}`, typed as `React.CSSProperties & Record<"--dither-cell", string>`), or pass `cell` to one component. 2 to 3px reads as texture, 4 to 6px as a deliberate pixel look, 8px and up as pixel art.

## Next.js and server components

- Files that use `DitherShader`, `useDitherColors`, `useFrameLoop` or a canvas start with `"use client"`. A server page imports and renders them like any component.
- `FillPattern`, `DitherPattern`, `fillStyle`, `ditherMaskStyle`, `toCSS` and `toSVG` run on the server.
- Inside a client component, generate SVG pattern ids with `useId()`. In a server component, derive them from a prop or a fixed name that is unique on the page.


### skills/dithercn/references/landing-pages.md

# Designing a landing page around a dither

A working dither on a generic page still reads as generated. The dither has to be the page's identity, drawn from what the product is, and the page around it has to be specific, quiet and true. Do this before you write a field.

## 1. Know the product

The page is for the product in this repo, not for dithercn. dithercn is the tool you build with: don't name it on the page, and don't make the page about dithering.

Read the README, `package.json`, the existing pages and any copy in the repo. Write yourself a short brief:

- What the product is and who it is for, in one sentence, in the product's own words.
- The one thing a visitor should do (install, sign up, download, book).
- The facts you can use: features, platforms, prices, numbers. Only facts that are in the repo or the user's message.

If there is no product to read about, ask the user what the page is for. If nobody can answer, pick something plausible, keep it modest, and say what you picked.

## 2. Find the dither in the subject

The hero dither should be something only this product would show. Take it from the product's own world and render that as a field, an image or a chart:

| The product is about             | A dither drawn from it                                                         |
| -------------------------------- | ------------------------------------------------------------------------------ |
| Maps, outdoors, travel           | Contour lines of real-looking terrain, a route over them                       |
| Audio, music, voice              | A waveform or spectrum, ridgelines stacked like a spectrogram                  |
| Money, trading, analytics        | A price line or volume ridges, a dense band where activity is                  |
| Infrastructure, uptime, networks | Packets along paths, a grid of hosts, a pulse at the incident                  |
| Weather, climate, energy         | Isobars, a radar sweep, heat rising off a surface                              |
| Sleep, health, calm              | A slow breathing ring, a tide line, a night sky                                |
| Food, drink, physical goods      | The product photo itself through `ditherImage`, steam, grain, light on a table |
| Space, science, research         | An eclipse, a starfield, orbits, a particle trace                              |
| A developer tool or API          | The product's real output: its chart, its diagram, its data, dithered          |

A soft glow or noise field fits almost any product, which is why it says nothing about this one. Use one only as a supporting layer.

## 3. Compose the page

Spend the boldness in one place: the hero dither. Keep everything else quiet and disciplined.

**Pick the hero that fits**, not the split layout by default:

- **Full-bleed field.** The dither fills the hero and the headline sits on cleared ground (see [recipes.md](recipes.md#a-hero-that-clears-its-headline)).
- **The product shot.** A real product photo or screenshot, dithered with `ditherImage`, large, with the headline beside or above it.
- **One big number or object.** A glow, ring or gauge behind a real figure the product has, with the label in HTML.
- **A live demo.** The dither responds to one control (a slider, a toggle, a value), so the page shows what the product does.

**Build the rest from the content.** A section exists because the product has something to say there, not because landing pages have one.

- Show, don't list. One wide section that shows a feature working beats three cards that name three features.
- Vary the rhythm: a wide section, then a narrow one; text left, then right. Avoid rows of identical cards.
- Use at most two or three dithers on the page, each tied to content: the hero, a chart of real data, a dithered product photo, one section break.
- One accent colour at most, from the dither palette. The dither ink carries the page's colour; buttons and text stay in the theme.
- Typography carries the personality. One family is fine. Set a clear scale with weight and size, sentence case throughout.
- Keep vertical rhythm even (about `py-24` to `py-32` between sections on desktop, `py-16` on a phone) and line lengths under 80 characters.

## 4. Write true, plain copy

- The headline says what the product does for whom, in plain words. No wordplay that needs the subhead to explain it.
- The subhead adds two specifics: how it works, what you get.
- Buttons say what happens: "Download for Mac", "Start a free trial", "Read the docs".
- Use only facts from step 1. No invented stats, testimonials, customer logos, ratings or prices. If a section needs a number the product doesn't have, drop the section.

## 5. Don't ship the tells

These make a page read as generated, whatever the dither looks like:

- An all-caps, letter-spaced label above every heading, or monospace micro-labels used as decoration.
- Numbered markers (01, 02, 03) on things that aren't a sequence.
- One word in the headline set apart in italic, grey or colour; a serif display line followed by a grey second line.
- A row of three identical feature cards; a stats strip with invented numbers.
- Captions or pills laid over a visual ("Field study 01", "Signal / in motion"); a round arrow button on a card that goes nowhere.
- A fake product UI built from divs; fake testimonials; placeholder logos.
- A glowing orb or gradient in a rounded card as the whole hero.
- Em dashes, "elevate", "seamless", "unleash", "next-gen", an arrow on every link, decorative coloured dots.

## 6. Look at it as a visitor

Screenshot the whole page at 1440px and 390px, in light and dark mode. Go through every item in section 5 against the screenshots and the code, one by one, and fix each one you find; search the code for `—` and `uppercase`. Then answer honestly:

- In five seconds, can you tell what the product is and what to do next?
- Is the dither the first thing you notice, and does it belong to this product?
- Would this page be mistaken for any other product's page? If yes, the hero or the copy is generic: go back to step 2.
- Remove one element that isn't earning its place.

Then run every check in [quality.md](quality.md).


### skills/dithercn/references/examples.md

# Examples

Components built on the engine. They are references, not a menu: install one when it is exactly what the user asked for, and otherwise write your own and borrow technique from the closest one. Each installs as plain source into `components/dithercn/<name>.tsx`, so you can read its field or SVG. Install one with:

```bash
npx shadcn@latest add https://dithercn.dev/r/<name>.json
```

Each docs page (the `.md` link) has usage, every prop and in-context examples. Read the installed source for the field and the technique.

## Backgrounds

- `aurora`: Curtains of light that fold, sway and shimmer, drawn as a dither, with props for colours, curtains, rays, tilt, drift and masks. Docs: https://dithercn.dev/docs/backgrounds/aurora.md
- `beams`: God rays from a point or an edge that sweep slowly and fade with distance. Docs: https://dithercn.dev/docs/backgrounds/beams.md
- `black-hole`: A black hole with a thin photon ring and a hot accretion disk seen at a slant, its far side lensed over the top and under the bottom, streaming round with one side brighter. Docs: https://dithercn.dev/docs/backgrounds/black-hole.md
- `contours`: A topographic map: contour lines over slowly drifting hills, with heavier index lines and a light hillshade. Docs: https://dithercn.dev/docs/backgrounds/contours.md
- `dither-fade`: A dithered edge that fades a section's content into a solid colour. Docs: https://dithercn.dev/docs/backgrounds/dither-fade.md
- `dither-globe`: A rotating dithered globe with land, a lit terminator, and optional pulsing markers and arcs. Docs: https://dithercn.dev/docs/backgrounds/dither-globe.md
- `dither-glow`: A soft dithered spotlight from an edge, a corner or any point, for heroes and cards. Docs: https://dithercn.dev/docs/backgrounds/dither-glow.md
- `dither-gradient`: A linear, radial or conic gradient drawn as a dither, with a slow noise drift. Docs: https://dithercn.dev/docs/backgrounds/dither-gradient.md
- `dither-orb`: A lit, dithered orb that slowly morphs and leans towards the pointer. Docs: https://dithercn.dev/docs/backgrounds/dither-orb.md
- `dot-map`: A flat world map in dithered dots with pulsing markers, dithered halos and dotted arcs. Docs: https://dithercn.dev/docs/backgrounds/dot-map.md
- `eclipse`: A dark disc with a glowing rim and a soft corona that breathes slowly. Docs: https://dithercn.dev/docs/backgrounds/eclipse.md
- `fire`: Flames rising from the edge of the box, with a hot base, tapering tongues that lick up and tear off, and embers that drift above them. Docs: https://dithercn.dev/docs/backgrounds/fire.md
- `flow-field`: A wind map: streamlines of a slowly turning, swirling flow, with bright streaks that travel along them and leave fading tails. Docs: https://dithercn.dev/docs/backgrounds/flow-field.md
- `galaxy`: A tilted spiral galaxy turning slowly, with a bright core, arms with knots of stars, dust lanes and fixed stars behind. Docs: https://dithercn.dev/docs/backgrounds/galaxy.md
- `halftone`: Print-style round dots on a rotated grid that grow with a noise, radial or linear source. Docs: https://dithercn.dev/docs/backgrounds/halftone.md
- `horizon`: A planet's horizon from space: a lit rim, a drifting aurora glow and fixed stars. Docs: https://dithercn.dev/docs/backgrounds/horizon.md
- `mesh-gradient`: Three to five colour blobs that drift and blend, drawn as a dither. Docs: https://dithercn.dev/docs/backgrounds/mesh-gradient.md
- `metaballs`: Soft blobs that drift, merge and split like a lava lamp, as shaded shapes or rings of contour lines. Docs: https://dithercn.dev/docs/backgrounds/metaballs.md
- `moire`: Two fine gratings of lines, rings or mesh laid over each other and sliding slowly, so huge interference bands bloom, sweep and turn across the box. Docs: https://dithercn.dev/docs/backgrounds/moire.md
- `noise-field`: A slow, folding noise texture in four styles (smoke, ridges, contours, marble), with a sized mask that clears space for text. Docs: https://dithercn.dev/docs/backgrounds/noise-field.md
- `plasma`: Classic plasma: overlapping sine waves that flow into each other, dithered in two colours or a palette. Docs: https://dithercn.dev/docs/backgrounds/plasma.md
- `rain`: Rain on a window at night: soft out-of-focus city lights behind the glass, beads that show them brighter like tiny lenses, and bigger drops that slide down in jerky runs and leave wet trails. Docs: https://dithercn.dev/docs/backgrounds/rain.md
- `retro-grid`: A perspective grid floor scrolling towards a horizon under a striped, glowing sun. Docs: https://dithercn.dev/docs/backgrounds/retro-grid.md
- `ridgelines`: Stacked ridge lines like a pulsar plot, each hiding the ones behind it, with peaks that shift slowly. Docs: https://dithercn.dev/docs/backgrounds/ridgelines.md
- `ripples`: Concentric rings spreading from one to four points and crossing like drops on still water. Docs: https://dithercn.dev/docs/backgrounds/ripples.md
- `silk`: Folds of silk catching the light, with a bright highlight along each crest. Docs: https://dithercn.dev/docs/backgrounds/silk.md
- `smoke`: Soft smoke billowing upward and thinning out, lit from above, with props for scale, height, wind and density. Docs: https://dithercn.dev/docs/backgrounds/smoke.md
- `starfield`: Dithered stars in three parallax layers that twinkle and drift slowly. Docs: https://dithercn.dev/docs/backgrounds/starfield.md
- `tunnel`: A slow flight down a tunnel of round or square rings, with spokes along the walls and fog at the vanishing point. Docs: https://dithercn.dev/docs/backgrounds/tunnel.md
- `voronoi`: A cellular surface like soap foam, crackle glaze or raised stone tiles, with walls of one width and seeds that drift so cells swell, shrink and trade edges. Docs: https://dithercn.dev/docs/backgrounds/voronoi.md
- `waves`: Layered swells under a glowing horizon, or thin lines like a sound wave. Docs: https://dithercn.dev/docs/backgrounds/waves.md

## Charts

- `area-chart`: One or more series drawn as a crisp line over a dithered fill that is densest under the line. Docs: https://dithercn.dev/docs/charts/area-chart.md
- `bar-chart`: Vertical bars, grouped or stacked, each filled with a dither and capped with a solid edge. Docs: https://dithercn.dev/docs/charts/bar-chart.md
- `cartesian-chart`: The shared frame behind the area, line and bar charts: scales, axes, the hover readout, the legend and an accessible data table.
- `donut-chart`: A donut or pie chart drawn in dither cells, with a colour and texture per slice, a spotlight and a centre that follows the pointer. Docs: https://dithercn.dev/docs/charts/donut-chart.md
- `gauge`: A radial gauge of dithered blocks that fill in to the value, with the reading in the middle. Docs: https://dithercn.dev/docs/charts/gauge.md
- `heatmap`: A calendar or matrix heatmap built from dither cells: each square steps from a few dots to solid, with a readout and a level scale. Docs: https://dithercn.dev/docs/charts/heatmap.md
- `line-chart`: Lines for one or more series, with optional dithered range bands and point markers. Docs: https://dithercn.dev/docs/charts/line-chart.md
- `progress-bar`: A progress bar built from dither cells: any fill texture with a solid leading edge, stacked parts, step segments and an indeterminate comet. Docs: https://dithercn.dev/docs/charts/progress-bar.md
- `radar-chart`: Series across several axes, drawn as polygons of dither cells whose density steps up ring by ring, with an axis scrub and legend spotlight. Docs: https://dithercn.dev/docs/charts/radar-chart.md
- `sparkline`: A tiny inline trend for tables and stat cards: a line, a dithered area and a dot on the latest value. Docs: https://dithercn.dev/docs/charts/sparkline.md
- `stat-card`: A KPI card with a value, a coloured delta and a dithered trend area on a dotted surface. Docs: https://dithercn.dev/docs/charts/stat-card.md
- `uptime-bar`: A status-page row of daily dithered bars with per-day tooltips and overall uptime. Docs: https://dithercn.dev/docs/charts/uptime-bar.md

## Interface

- `avatar`: A generative avatar drawn from a string as a mirrored dither face on a lit, dithered disc, with an overlapping avatar group. Docs: https://dithercn.dev/docs/interface/avatar.md
- `dither-button`: A button with a lit, dithered surface that brightens on hover and presses in on click, in four fills, two variants and any palette colour. Docs: https://dithercn.dev/docs/interface/dither-button.md
- `dither-card`: A card with a dithered glow in a corner or along an edge and a dithered rim on its border, which can grow on hover. Docs: https://dithercn.dev/docs/interface/dither-card.md
- `dither-slider`: A range slider on Radix Slider whose fill is a Bayer ramp that gets denser towards a lit, dithered thumb, with one or two thumbs, steps, tick marks and a readout. Docs: https://dithercn.dev/docs/interface/dither-slider.md
- `dither-switch`: A Radix toggle switch whose track fills with dither behind the thumb, stepping through the Bayer levels, with a lit dithered knob, four fills and any palette colour. Docs: https://dithercn.dev/docs/interface/dither-switch.md
- `dither-tabs`: Tabs whose dithered pill or underline indicator glides to the chosen tab, dissolving out of the old one and in at the new one through the Bayer levels. Docs: https://dithercn.dev/docs/interface/dither-tabs.md
- `divider`: A horizontal or vertical dithered rule with fading ends and an optional label. Docs: https://dithercn.dev/docs/interface/divider.md
- `dropzone`: A file drop area with a dithered dashed border that marches round its edge, thickens and pulls a glow in on drag-over and turns red for a rejected file, with a file list showing dithered progress. Docs: https://dithercn.dev/docs/interface/dropzone.md
- `empty-state`: A lit, dithered illustration (box, magnifier, folder or planet) with a title, a description and an action, for views with nothing in them yet. Docs: https://dithercn.dev/docs/interface/empty-state.md
- `loader`: A small dithered loading indicator: a ring with a comet tail, three dissolving dots, a pulse or a bar. Docs: https://dithercn.dev/docs/interface/loader.md
- `not-found`: A complete 404 block with a big dithered code, a message and actions. Docs: https://dithercn.dev/docs/interface/not-found.md
- `skeleton`: Loading placeholders for blocks, text lines and avatars, drawn in dither, with a dense band that sweeps across or a pulse that steps through the Bayer levels. Docs: https://dithercn.dev/docs/interface/skeleton.md

## Text

- `dissolve-text`: Text that dissolves in through Bayer thresholds by character, word or line, in any order, settling solid or into a dithered texture. Docs: https://dithercn.dev/docs/text/dissolve-text.md
- `dither-number`: An animated number with tabular digits that roll or resolve through a dither, Intl formatting, prefix and suffix, colour and size presets. Docs: https://dithercn.dev/docs/text/dither-number.md
- `dither-text`: Display text whose letters are filled with a dithered gradient, noise, dots or hatching in any palette colour, kept as real, selectable text. Docs: https://dithercn.dev/docs/text/dither-text.md
- `scramble-text`: Text that resolves character by character through dithered blocks and glyphs, with no layout shift, on mount, in view, hover or text change. Docs: https://dithercn.dev/docs/text/scramble-text.md

## Images

- `dither-image`: Any image dithered to a preset (ink, duotone, newsprint, gameboy, riso) or your own palette, resolving from coarse to fine. Docs: https://dithercn.dev/docs/images/dither-image.md
- `dithered-logo`: An SVG or PNG logo redrawn on a pixel grid with exact edges, a dithered fill and an optional shimmer or scan line. Docs: https://dithercn.dev/docs/images/dithered-logo.md
- `image-compare`: A draggable, keyboard-accessible before and after slider between a dithered image and the original or another dither. Docs: https://dithercn.dev/docs/images/image-compare.md
- `logo-marquee`: A looping row or still wall of logos in one dithered treatment, with soft or dithered edge fades. Docs: https://dithercn.dev/docs/images/logo-marquee.md
- `scroll-reveal-image`: An image that sharpens from coarse dithered blocks to the full photo as it scrolls into view. Docs: https://dithercn.dev/docs/images/scroll-reveal-image.md

## TEXT 5: dithercn component API (generated from the vendored source)

# dithercn component API (generated from vendored source @ e37b626)

Props listed are the component's own props (from its source); inherited DOM props (className, style, children, etc.) are noted as 'extends'. Defaults come from the component's destructuring.

## area-chart
`import { AreaChart } from "@/components/dithercn/area-chart"`
Types: Accessor, ChartSeries, ValueFormat, AreaStack, AreaChartProps

**AreaChartProps**
extends: extends Omit<ComponentProps<"div">, "children">, ChartStyleProps
- `data: readonly T[]` — One entry per point along the x axis, in order.
- `x: Accessor<T, string | number>` — Key (or function) for the x axis label, such as a date or month.
- `series: NonEmpty<ChartSeries<T>>` — One or more series. Later series draw on top.
- `stack?: AreaStack` = `"none"` — `none`: series overlap, each from the baseline. `stacked`: each sits on the ones before it. `percent`: stacked and scaled to 100%. Default `none`.
- `height?: number` = `240` — Height in px, axes included. Default 240.
- `level?: number` = `0.625` — Gradient only: coverage of the densest band, just under the line, 0 to 1. Default 0.625.
- `curve?: "smooth" | "linear"` = `"smooth"` — `smooth` (monotone, never overshoots) or `linear`. Default `smooth`.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `bayer4`.
- `cell?: number` — Dither cell in px. Default `--dither-cell`.
- `axes?: boolean` = `true` — Show the y and x axes. Default true.
- `tooltip?: boolean` = `true` — Show the readout while scrubbing. Default true.
- `legend?: boolean` — Show the legend. Default: when there are two or more series.
- `format?: ValueFormat` — How values are written on the axis, in the readout and in the table: `Intl.NumberFormat` options or a function. Default compact (1.2K).

## aurora
`import { Aurora } from "@/components/dithercn/aurora"`
Types: AuroraMask, AuroraDirection, AuroraProps

**AuroraProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `tipColor?: DitherColor` = `color` — The faint tops of the rays, for a two-tone sky. Default: `color`.
- `background?: DitherColor` = `"--dither-paper"` — The sky behind. Default `"--dither-paper"`.
- `curtains?: number` = `3` — Number of curtains, 1 to 6. Default 3.
- `height?: number` = `0.42` — Where the lowest bright edge hangs, 0 (bottom) to 1 (top). Default 0.42.
- `spread?: number` = `0.11` — Vertical gap between curtains, 0 to 0.3. Default 0.11.
- `sway?: number` = `1` — How far the edges fold, 0 (straight) to 3. Default 1.
- `turbulence?: number` = `0.6` — Fine ripples along the edges, 0 to 2. Default 0.6.
- `rays?: number` = `8` — How many rays fit across, 2 (broad bands) to 20 (fine needles). Default 8.
- `length?: number` = `0.45` — How far the rays reach up, 0 (short) to 1 (long). Default 0.45.
- `glow?: number` = `0.9` — Brightness of the edge line, 0 to 2. Default 0.9.
- `intensity?: number` = `0.95` — Brightness of the curtains, 0 to 1. Default 0.95.
- `shimmer?: number` = `0.2` — Slow brightness ripple, 0 to 1. Default 0.2.
- `scale?: number` = `1` — Horizontal zoom: higher values fit more folds across. Default 1.
- `tilt?: number` = `0` — Tilt of the curtains in degrees, -45 to 45. Default 0.
- `drift?: number` = `0` — Sideways travel, -2 (left) to 2 (right). Default 0.
- `direction?: AuroraDirection` = `"up"` — Which way the rays point. Default `"up"`.
- `mask?: AuroraMask` = `"none"` — Fade it out where text sits. Default `"none"`.

## avatar
`import { avatarFace, avatarColor, Avatar, AvatarGroup } from "@/components/dithercn/avatar"`
Types: AvatarFace, AvatarStatus, AvatarProps, AvatarGroupProps

**AvatarProps**
extends: Omit<ComponentProps<"span">, "children" | "color">
- `name: string` — The string the face is drawn from, usually a name, email or id. Also the accessible name.
- `label?: string` — Accessible name when `name` is an id. Default `name`.
- `size?: number` = `32` — Diameter in pixels. Default 40, or the group's size.
- `color?: DitherColor` — A palette name or any CSS colour. Default: picked from `name`.
- `fill?: FillVariant` = `"gradient"` — How each block is drawn. Default `"gradient"`.
- `shape?: "circle" | "square"` = `"circle"` — `circle` or a rounded `square`. Default `"circle"`.
- `ring?: boolean` = `false` — A ring in the avatar's colour, for the current user or a selection. Default `false`.
- `status?: AvatarStatus` — A presence dot in the corner, announced with the name.
- `bloom?: Bloom` = `"off"` — A soft glow in the avatar's colour. Default `"off"`.

**AvatarGroupProps**
extends: Omit<ComponentProps<"div">, "children">
- `children: ReactNode` — `Avatar` elements.
- `max?: number` — Show at most this many, then a "+N" chip. Default: all.
- `size?: number` = `32` — Diameter of every avatar in pixels. Default 32.
- `outline?: string` = `"var(--background)"` — Colour of the gap around each avatar: match the surface behind the group. Default `var(--background)`.
- `moreLabel?: (count: number) => string` = `(count) => `${count} more`` — What the "+N" chip announces. Default `"N more"`.

## bar-chart
`import { BarChart } from "@/components/dithercn/bar-chart"`
Types: Accessor, ChartSeries, ValueFormat, BarLayout, BarChartProps

**BarChartProps**
extends: extends Omit<ComponentProps<"div">, "children">, ChartStyleProps
- `data: readonly T[]` — One entry per bar (or group of bars), in order.
- `x: Accessor<T, string | number>` — Key (or function) for each bar's category label.
- `series: NonEmpty<ChartSeries<T>>` — One or more series. With several, bars sit side by side or stack.
- `layout?: BarLayout` = `"grouped"` — `grouped`: series side by side. `stacked`: series on top of each other. `percent`: stacked and scaled to 100%. Default `grouped`.
- `highlight?: number | "last" | "max" | "none"` = `"last"` — The bar drawn emphasised while nothing is scrubbed: an index, the `last`, the `max`, or `none`. Default `last`. An emphasised bar is a denser dither, solid at the top and never thinner than an ordinary bar's peak, with its value written above it.
- `height?: number` = `240` — Height in px, axes included. Default 240.
- `level?: number` = `0.75` — Coverage at the top of each gradient bar, 0 to 1, and where the emphasised bar's denser ramp settles for every textured fill. Default 0.75.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix of gradient bars and of the emphasised bar's ramp. Default `bayer4`.
- `cell?: number` — Dither cell in px. Default `--dither-cell`.
- `axes?: boolean` = `true` — Show the y and x axes. Default true.
- `tooltip?: boolean` = `true` — Show the readout while scrubbing. Default true.
- `legend?: boolean` — Show the legend. Default: when there are two or more series.
- `format?: ValueFormat` — How values are written on the axis, in the readout and in the table: `Intl.NumberFormat` options or a function. Default compact (1.2K).

## beams
`import { Beams } from "@/components/dithercn/beams"`
Types: BeamsOrigin, BeamsProps

**BeamsProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `origin?: BeamsOrigin` = `[0.18, -0.12]` — Where the light comes from, as fractions of the box from the top left. Put it outside the box for a light just out of frame, or far away for near-parallel rays from an edge. Default `[0.18, -0.12]`.
- `angle?: number` = `160` — Direction the light points, in degrees as in CSS: 180 is down. Default 160.
- `spread?: number` = `80` — Width of the cone of light in degrees. Default 80.
- `rays?: number` = `9` — How many separate rays, roughly. Default 9.
- `sweep?: number` = `6` — How far the rays sweep back and forth, in degrees. 0 holds them still. Default 6.
- `reach?: number` = `1` — How far the light reaches from where it enters the box, as a share of the box diagonal. Default 1.

## black-hole
`import { BlackHole } from "@/components/dithercn/black-hole"`
Types: BlackHolePoint, BlackHoleDirection, BlackHoleProps

**BlackHoleProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `tilt?: number` = `80` — How far the disk leans away, in degrees: 0 is face-on, 88 nearly edge-on. Default 80.
- `angle?: number` = `90` — Direction of the disk's long axis, in degrees as in CSS: 0 is up, 90 right. Default 90.
- `direction?: BlackHoleDirection` = `"clockwise"` — Which way the disk turns, and so which side is brighter. Default `"clockwise"`.
- `center?: BlackHolePoint` = `CENTRE` — Centre of the black hole. Default `[0.5, 0.5]`.
- `size?: number` = `0.5` — Radius of the accretion disk as a share of the box's shorter side. The shadow's radius is 0.3 of it. Default 0.5.
- `disk?: number` = `1` — Brightness of the accretion disk, 0 (only the shadow, the photon ring and the stars) to 1.5. Default 1.
- `stars?: number` = `1` — How many background stars, 0 to 3. Default 1.
- `colorField?: boolean` = `false` — Colour the dots by temperature instead of brightness: the last palette colour on the photon ring and the hot inner disk, fading through the palette to the first ink colour at the cool rim, with a palette colour for each star. Give it three or more colours, such as `["--dither-paper", "red", "orange", "--dither-ink"]`. The shadow stays paper on any theme. Default `false`.

## cartesian-chart
`import { readLabel, readValue, toFormatter, seriesColor, useChartSize, quantizeLevel, niceScale, linearPath, monotonePath, useReveal, CartesianChart, listLabels, chartSummary } from "@/components/dithercn/cartesian-chart"`
Types: KeyOfType, Accessor, ValueFormat, ChartSeries, NonEmpty, ChartSize, Scale, Point, Plot, ChartContext, ScrubPoint, ReadoutRow, ChartStyleProps, CartesianChartProps

**ChartStyleProps** — Props every cartesian chart shares.
- `fill?: FillVariant` — Texture of the fills: `gradient`, `dotted`, `hatched` or `solid`.
- `bloom?: Bloom` — Soft glow in each series' colour behind its fill: `off`, `low` or `high`. Default `off`.
- `colors?: readonly DitherColor[]` — Colours by series position, as palette names or CSS colours. A series' own `color` wins.
- `interactive?: boolean` — Hover, keyboard scrubbing, readout and legend spotlight. `false` for decorative charts. Default true.
- `animate?: boolean` — Entrance motion. Default true; always off under reduced motion.

**CartesianChartProps**
extends: extends Omit< ComponentProps<"div">, "children" >
- `data: readonly T[]`
- `x: Accessor<T, string | number>` — Category label for a datum, shown on the x axis and in the readout.
- `series: NonEmpty<ChartSeries<T>>`
- `colors: readonly DitherColor[] | undefined`
- `scale: Scale`
- `layout: "point" | "band"` — `point`: data sit on the plot edges and between. `band`: each datum owns a slot.
- `height: number`
- `axes: boolean`
- `tooltip: boolean`
- `legend: boolean`
- `interactive: boolean`
- `animate: boolean`
- `cell?: number`
- `formatValue: (value: number) => string`
- `formatTick?: (value: number) => string` = `formatValue` — Axis tick labels. Default `formatValue`.
- `readout?: (datum: T) => readonly ReadoutRow[]` — Readout rows for a datum. Default: every series' value.
- `swatch: (index: number, color: DitherColor) => ReactNode` — Legend key for one series.
- `scrub: "line" | "column"` — `line`: a crosshair with a marker per series. `column`: a soft band behind the category.
- `pointsAt: (index: number, context: ChartContext) => readonly ScrubPoint[]` — Where each series sits at a datum: markers and the readout anchor.
- `activeMarks?: (index: number, context: ChartContext) => ReactNode` — Extra marks for the scrubbed datum, such as solid bars.
- `summary: string` — Short description of the chart, read before the data table.
- `children: (context: ChartContext) => ReactNode`

## contours
`import { Contours } from "@/components/dithercn/contours"`
Types: ContoursProps

**ContoursProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `lines?: number` = `14` — How many contour lines from the lowest ground to the highest, 4 to 32. Default 14.
- `scale?: number` = `1` — Size of the hills. Higher values pack more of them in. Default 1.
- `index?: number` = `5` — Every how many lines one is drawn heavier, as on a survey map. 0 draws them all the same. Default 5.
- `relief?: number` = `0.5` — How strongly the slopes facing away from the light are shaded, 0 to 1. Default 0.5.

## dissolve-text
`import { DISSOLVE_FILLS, DISSOLVE_ORDERS, DissolveText } from "@/components/dithercn/dissolve-text"`
Types: DissolveMatrix, DissolveFill, DissolveOrder, DissolveTextTag, DissolveTextProps

**DissolveTextProps**
extends: Omit< HTMLAttributes<HTMLElement>, "children" | "color" >
- `children: string` — The text. Each character (or word) stays real, selectable text.
- `as?: DissolveTextTag` — The element to render. Default `"span"`.
- `by?: "char" | "word" | "line"` = `"char"` — Dissolve each character, each word, or the whole text at once. Default `"char"`.
- `direction?: DissolveOrder` = `"start"` — The order units dissolve in. Default `"start"`.
- `trigger?: "mount" | "in-view"` = `"in-view"` — Start on mount, or when scrolled into view. Default `"in-view"`.
- `show?: boolean` = `true` — `false` dissolves the text out; `true` brings it back. Default `true`.
- `color?: DitherColor` — Text colour: a palette name or any CSS colour. Default: the text colour.
- `accent?: DitherColor | "none"` = `"none"` — Colour each unit has while it dissolves in, fading to `color`. `"none"` skips it. Default `"none"`.
- `fill?: DissolveFill` = `"solid"` — What the letters settle into. Default `"solid"`.
- `level?: number` = `0.625` — Gradient fill only: coverage the letters settle at, 0 to 1. Default 0.625.
- `duration?: number` = `MOTION.slow` — Milliseconds for one character, word or line. Default 600.
- `stagger?: number` — Milliseconds between one unit and the next. Default 28 per character, 90 per word.
- `delay?: number` = `0` — Milliseconds before the first unit starts. Default 0.
- `speed?: number` = `1` — Multiplies every timing: 2 plays twice as fast. Default 1.
- `matrix?: DissolveMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default `--dither-cell`.

## dither-button
`import { DitherButton } from "@/components/dithercn/dither-button"`
Types: DitherButtonVariant, DitherButtonSize, DitherButtonProps

**OwnProps**
- `variant?: DitherButtonVariant` = `"filled"` — `filled` is the lit colour surface; `outline` is a faint tint that fills in on hover. Default `"filled"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the shade: a Bayer ramp, a dot lattice, diagonals, or a thin rim. Default `"gradient"`.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `size?: DitherButtonSize` = `"md"` — Default `"md"`. `icon` is a square for a lone icon; give it an `aria-label`.
- `bloom?: Bloom` = `"off"` — A soft glow in the button's colour. Default `"off"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `loading?: boolean` = `false` — Show a busy state: the label stays, the button ignores clicks and reports `aria-busy`. Default `false`.
- `asChild?: boolean` = `false` — Render your own element (a link) with the button's look, as shadcn's `asChild`. Default `false`.
- `children?: ReactNode`

**DitherButtonProps**
extends: OwnProps & Omit<ComponentProps<"button">, "children" | "color">
- `variant?: DitherButtonVariant` = `"filled"` — `filled` is the lit colour surface; `outline` is a faint tint that fills in on hover. Default `"filled"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the shade: a Bayer ramp, a dot lattice, diagonals, or a thin rim. Default `"gradient"`.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `size?: DitherButtonSize` = `"md"` — Default `"md"`. `icon` is a square for a lone icon; give it an `aria-label`.
- `bloom?: Bloom` = `"off"` — A soft glow in the button's colour. Default `"off"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `loading?: boolean` = `false` — Show a busy state: the label stays, the button ignores clicks and reports `aria-busy`. Default `false`.
- `asChild?: boolean` = `false` — Render your own element (a link) with the button's look, as shadcn's `asChild`. Default `false`.
- `children?: ReactNode`

## dither-card
`import { DitherCard } from "@/components/dithercn/dither-card"`
Types: DitherCardGlow, DitherCardProps

**DitherCardProps**
extends: Omit<ComponentProps<"div">, "color">
- `glow?: DitherCardGlow` = `"top-left"` — Where the glow sits. Default `"top-left"`.
- `reach?: number` = `240` — Glow size in pixels, from its origin to where it fades out. Default 240.
- `strength?: number` = `0.5` — Densest dither level, at the origin, 0 to 1. Default 0.5.
- `interactive?: boolean` = `false` — Grow and densify the glow on hover and keyboard focus. Default `false`.
- `color?: DitherColor` = `"ink"` — Glow colour: a palette name or any CSS colour. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the glow. Default `"gradient"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` = `3` — Size of one dither cell in CSS pixels. Default 3.
- `rim?: boolean` = `true` — Light the card's border with dither, densest near the glow. Default `true`.
- `radius?: number` = `14` — Corner radius in pixels, matched by the rim. Default 14.

## dither-fade
`import { DitherFade } from "@/components/dithercn/dither-fade"`
Types: DitherFadeSide, DitherFadeProps

**DitherFadeProps**
- `side?: DitherFadeSide` = `"bottom"` — The edge of the parent to fade into. Default `"bottom"`.
- `size?: number | string` = `160` — Depth of the fade: CSS pixels, or any CSS length such as `"30%"`. Default 160.
- `color?: DitherColor` = `"--dither-paper"` — The colour the content fades into, usually the next section's background. Default `--dither-paper`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default `--dither-cell`.
- `animate?: boolean` = `false` — `true` lets the edge drift slowly, drawn with WebGL. Default `false`, a still CSS fade.
- `className?: string` — Extra classes for the fade's box.

## dither-globe
`import { DitherGlobe } from "@/components/dithercn/dither-globe"`
Types: LatLon, GlobeMarker, GlobeArc, DitherGlobeProps

**DitherGlobeProps**
extends: Omit<ComponentProps<"div">, "children">
- `accent?: DitherColor` = `"orange"` — Colour of markers and arcs unless they set their own. Default `"orange"`.
- `markers?: readonly GlobeMarker[]` = `NO_MARKERS` — Locations to mark. Markers on the far side are hidden.
- `arcs?: readonly GlobeArc[]` = `NO_ARCS` — Connections between places, lifted off the surface.
- `speed?: number` = `6` — Degrees of rotation per second. Negative spins the other way. Default 6.
- `start?: number` = `10` — Longitude facing the viewer at the start, in degrees. Default 10.
- `tilt?: number` = `18` — How far the north pole leans towards the viewer, in degrees. Default 18.
- `light?: number` = `300` — Where the light comes from, in degrees clockwise from the top. Default 300 (upper left).
- `ocean?: number` = `0.18` — Brightness of the sea on the lit side, 0 to 1. Default 0.18.
- `atmosphere?: boolean` = `true` — A thin dithered glow around the lit rim. Default true.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `animate?: boolean` = `true` — Spin and pulse. false draws one still frame; reduced motion does the same. Default true.

## dither-glow
`import { DitherGlow } from "@/components/dithercn/dither-glow"`
Types: GlowPoint, GlowPosition, DitherGlowProps

**DitherGlowProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `position?: GlowPosition` = `"top"` — Where the light comes from. Default `"top"`.
- `radius?: number` = `0.7` — How far the light reaches. 1 reaches the farthest corner. Default 0.7.
- `intensity?: number` = `0.75` — Brightness at the centre, 0 (none) to 1 (full ink). Default 0.75.

## dither-gradient
`import { DitherGradient } from "@/components/dithercn/dither-gradient"`
Types: GradientPoint, GradientShape, DitherGradientProps

**DitherGradientProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" > & GradientShape
- `mode?: "linear"`
- `angle?: number` — Direction in degrees, as in CSS: 0 points up, 90 right. Default 180.
- `center?: never`
- `radius?: never`
- `from?: number` = `0` — Tone at the start of the gradient, 0 (paper) to 1 (ink). Default 0.
- `to?: number` = `1` — Tone at the end of the gradient. Default 1.
- `noise?: number` = `0.12` — How far a slow noise drift bends the bands, 0 to 1. Default 0.12.

## dither-image
`import { DITHER_IMAGE_PRESETS, IMAGE_PRESETS, resolveLook, splitLook, loadImage, useLoadedImage, useSeen, coarsen, useDitherGrid, rasterize, byLuminance, prepareTones, ditherPixels, renderDitheredImage, sizeCanvas, paintFrame, CANVAS_CLASS, FADE_CLASS, useDitherSource, LoadingField, DitherImage } from "@/components/dithercn/dither-image"`
Types: DitherGrid, ImageFit, DitherImagePreset, PresetRecipe, ToneOptions, DitherLook, ResolvedLook, ImageStatus, DitherFrame, FrameRenderer, DitherImageProps

**DitherImageProps**
extends: Omit<ComponentProps<"div">, "children"> & DitherLook
- `preset?: DitherImagePreset` = `"duotone"` — A starting look. Default `"duotone"`.
- `palette?: DitherPalette` — Two to four colours, which replace the preset's. Palette names such as `"green"` work. Sorted from dark to light, so dark parts of the image take the darkest colour.
- `method?: DitherMethod` — Dither algorithm. Default from the preset.
- `cell?: number` — Size of one cell in CSS pixels. Default from the preset.
- `contrast?: number` — 1 leaves contrast alone. Default from the preset.
- `brightness?: number` = `0` — Shifts every tone, from -1 to 1. Default 0.
- `invert?: boolean` = `false` — Swap light and dark. Default `false`.
- `normalize?: boolean` = `true` — Stretch the image's tones to fill the palette. Default `true`.
- `sharpen?: number` = `0.3` — Edge sharpening before dithering, 0 to 1. Default 0.3.
- `fit?: ImageFit` = `"cover"` — How the image fills its box, as in `object-fit`. Default `"cover"`.
- `src: string` — Image URL. Cross-origin images need CORS headers.
- `alt: string` — Describes the image. Pass `""` for a decorative image.
- `ratio?: number` — Width over height. Default: the image's own ratio, once it loads. A height set in `className` wins.
- `resolve?: boolean` = `true` — Resolve from coarse blocks to full detail when the image first appears. Off under reduced motion. Default `true`.

## dither-number
`import { DITHER_NUMBER_EFFECTS, DITHER_NUMBER_SIZES, DitherNumber } from "@/components/dithercn/dither-number"`
Types: DitherNumberMatrix, DitherNumberEffect, DitherNumberSize, DitherNumberProps

**DitherNumberProps**
extends: Omit< HTMLAttributes<HTMLSpanElement>, "children" | "color" | "prefix" >
- `value: number` — The number to show. Change it and the digits move to the new value.
- `from?: number` = `0` — Where the first run starts. Default 0.
- `format?: Intl.NumberFormatOptions` — Passed to `Intl.NumberFormat`: currency, percent, compact notation, decimals.
- `locales?: Intl.LocalesArgument` — Passed to `Intl.NumberFormat`. Set it when the server and client must format the same way. Default: the visitor's locale.
- `prefix?: string` — Text before the number, such as `"+"` or `"~"`.
- `suffix?: string` — Text after the number, such as `" ms"` or `" users"`.
- `affixClassName?: string` — Classes for the prefix and suffix, for example a smaller, muted unit.
- `effect?: DitherNumberEffect` = `"roll"` — How digits move. Default `"roll"`.
- `trigger?: "mount" | "in-view"` = `"in-view"` — Start the first run on mount, or when scrolled into view. Default `"in-view"`.
- `size?: DitherNumberSize` — A type preset. Leave it unset to size the number with your own classes.
- `color?: DitherColor` — Colour of the number: a palette name or any CSS colour. Default: the text colour.
- `accent?: DitherColor | "none"` = `"ink"` — Colour a digit takes while it moves, fading back as it lands. `"none"` keeps it the number's colour. Default `"ink"`.
- `duration?: number` — Milliseconds per change. Default 900 for roll, 560 for resolve.
- `stagger?: number` = `40` — Milliseconds between one digit starting and the next, left to right. Default 40.
- `matrix?: DitherNumberMatrix` = `"bayer4"` — Threshold matrix for the dithered edges and the resolve. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default: about 1/30 of the font size, at least 1.

## dither-orb
`import { DitherOrb } from "@/components/dithercn/dither-orb"`
Types: DitherOrbProps

**DitherOrbProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" | "palette" >
- `highlight?: DitherColor` — A third, brighter tone for the specular highlight, such as `"#fff"`. Default: none, the highlight stays in `color`.
- `background?: DitherColor` = `"--dither-paper"` — Colour behind the orb. `"transparent"` floats it over the page. Default `"--dither-paper"`.
- `size?: number` = `0.26` — Radius as a share of the box's shorter side, 0.1 to 0.5. Default 0.26.
- `morph?: number` = `1` — How much the outline wobbles, 0 for a perfect sphere. Default 1.
- `lean?: number` = `1` — How far the orb and its light lean towards the pointer, 0 to turn it off. Default 1.
- `glow?: number` = `0.5` — Strength of the dithered glow around the orb, 0 to 1. Default 0.5.

## dither-slider
`import { DitherSlider } from "@/components/dithercn/dither-slider"`
Types: DitherSliderSize, DitherSliderProps

**RootProps**
extends: Omit< ComponentProps<typeof Slider.Root>, "asChild" | "children" | "color" | "dir" | "inverted" | "orientation" >

**OwnProps**
- `label: string` — What the slider sets. Shown above the track and used as the accessible name.
- `hideLabel?: boolean` = `false` — Keep the label and readout for screen readers only. Default `false`.
- `showValue?: boolean` = `true` — Show the current value (or range) beside the label. Default `true`.
- `showRange?: boolean` = `false` — Show `min` and `max` under the ends of the track. Default `false`.
- `ticks?: boolean | readonly number[]` = `false` — Tick marks under the track: `true` for one per step, or the values to mark. Default `false`.
- `unit?: string` = `""` — Shown after each value, such as `"%"` or `" ms"`.
- `format?: Intl.NumberFormatOptions` = `{ maximumFractionDigits: 1 }` — `Intl.NumberFormat` options for values. Default: up to one decimal.
- `thumbLabels?: readonly string[]` — Accessible names for each thumb. Default: the label, or `"<label>, minimum"` and `"<label>, maximum"` for two.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `size?: DitherSliderSize` = `"md"` — Track and thumb size. Default `"md"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the slider's colour behind the fill and thumbs. Default `"off"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix of the ramp. Default `"bayer4"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.

**DitherSliderProps**
extends: OwnProps & RootProps
- `label: string` — What the slider sets. Shown above the track and used as the accessible name.
- `hideLabel?: boolean` = `false` — Keep the label and readout for screen readers only. Default `false`.
- `showValue?: boolean` = `true` — Show the current value (or range) beside the label. Default `true`.
- `showRange?: boolean` = `false` — Show `min` and `max` under the ends of the track. Default `false`.
- `ticks?: boolean | readonly number[]` = `false` — Tick marks under the track: `true` for one per step, or the values to mark. Default `false`.
- `unit?: string` = `""` — Shown after each value, such as `"%"` or `" ms"`.
- `format?: Intl.NumberFormatOptions` = `{ maximumFractionDigits: 1 }` — `Intl.NumberFormat` options for values. Default: up to one decimal.
- `thumbLabels?: readonly string[]` — Accessible names for each thumb. Default: the label, or `"<label>, minimum"` and `"<label>, maximum"` for two.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `size?: DitherSliderSize` = `"md"` — Track and thumb size. Default `"md"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the slider's colour behind the fill and thumbs. Default `"off"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix of the ramp. Default `"bayer4"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.

## dither-switch
`import { DitherSwitch } from "@/components/dithercn/dither-switch"`
Types: DitherSwitchSize, DitherSwitchProps

**OwnProps**
- `color?: DitherColor` = `"ink"` — Colour of the ink when on: a palette name or any CSS colour. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the shade when on and of the track when off: a Bayer ramp, a dot lattice, diagonals, or a thin rim. Default `"gradient"`.
- `size?: DitherSwitchSize` = `"md"` — Track of 34×20, 42×24 or 54×30 pixels. Default `"md"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the ink's colour when on. Default `"off"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.

**DitherSwitchProps**
extends: OwnProps & Omit<ComponentProps<typeof SwitchPrimitive.Root>, "children" | "color">
- `color?: DitherColor` = `"ink"` — Colour of the ink when on: a palette name or any CSS colour. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the shade when on and of the track when off: a Bayer ramp, a dot lattice, diagonals, or a thin rim. Default `"gradient"`.
- `size?: DitherSwitchSize` = `"md"` — Track of 34×20, 42×24 or 54×30 pixels. Default `"md"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the ink's colour when on. Default `"off"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.

## dither-tabs
`import { DitherTabs, DitherTabsList, DitherTabsTrigger, DitherTabsContent } from "@/components/dithercn/dither-tabs"`
Types: DitherTabsVariant, DitherTabsProps, DitherTabsListProps, DitherTabsTriggerProps, DitherTabsContentProps

**DitherTabsProps**
extends: ComponentProps<typeof TabsPrimitive.Root>
- `variant?: DitherTabsVariant` = `"pill"` — `pill` lights a dithered surface behind the label; `underline` draws a dithered bar under it. Default `"pill"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `bloom?: Bloom` = `"off"` — A soft glow in the indicator's colour. Default `"off"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix: the order cells switch on and off as the indicator moves. Default `"bayer4"`.

**DitherTabsListProps**
extends: ComponentProps<typeof TabsPrimitive.List>

**DitherTabsTriggerProps**
extends: ComponentProps< typeof TabsPrimitive.Trigger >

**DitherTabsContentProps**
extends: ComponentProps< typeof TabsPrimitive.Content >

## dither-text
`import { DITHER_TEXT_FILLS, DitherText } from "@/components/dithercn/dither-text"`
Types: DitherTextFillName, DitherTextDirection, DitherTextFill, DitherTextTag, DitherTextProps

**DitherTextProps**
extends: Omit< HTMLAttributes<HTMLElement>, "children" | "color" > & DitherTextFill
- `fill: "noise"`
- `scale?: number` — Size of the noise blobs: higher values give smaller blobs. Default 3.
- `children: ReactNode` — The text. It stays real, selectable text.
- `as?: DitherTextTag` — The element to render. Default `"span"`.
- `color?: DitherColor` = `"ink"` — Ink colour: a palette name or any CSS colour. Default `"ink"`.
- `direction?: DitherTextDirection` = `"down"` — Gradient: the way the fill thins out, from its dense side (`"down"` is solid at the top). Noise, dotted and hatched: the way it drifts. Default `"down"`.
- `from?: number` = `1` — Tone at the dense end, 0 (no ink) to 1 (solid). Default 1.
- `to?: number` = `0.4` — Tone at the sparse end. Default 0.4.
- `ghost?: number` — Opacity of the ink between the dots, 0 to 1, so textured letters keep their shape. Default 0.2 for dotted and hatched, 0 otherwise.
- `bloom?: Bloom` = `"off"` — A soft glow in the ink colour. Default `"off"`.
- `palette?: DitherPalette` — Colours from the lightest tone to the darkest, for a multi-tone fill. Overrides `color` and `ghost`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix for gradient and noise. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default: about 1/24 of the font size, at least 2, so hero and section sizes both read well.
- `animate?: boolean` = `true` — Slowly shift the fill. Default `true`.
- `speed?: number` = `1` — How fast the fill shifts. Default 1.

## dithered-logo
`import { LOGO_EFFECTS, DitheredLogo } from "@/components/dithercn/dithered-logo"`
Types: LogoSource, LogoTone, LogoEffect, DitheredLogoProps

**DitheredLogoProps**
extends: Omit<ComponentProps<"div">, "children">
- `src: string` — SVG or PNG URL. Cross-origin files need CORS headers.
- `alt: string` — The brand name, read out by screen readers. `""` hides it.
- `tone?: LogoTone` = `"mono"` — One ink, or the file's own colours. Default `"mono"`.
- `source?: LogoSource` = `"alpha"` — Which pixels belong to the logo. Default `"alpha"`.
- `fill?: FillVariant` = `"gradient"` — Texture inside the letterforms. Default `"gradient"`.
- `outline?: boolean` = `true` — Keep a solid outline one cell wide, so the shapes stay exact however open the fill is. Default `true`.
- `floor?: number` = `0.3` — Gradient fill: how much ink is left at the bottom, 0 to 1. Default 0.3.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold pattern for the gradient fill. Default `"bayer4"`.
- `cell?: number` = `1` — Size of one cell in CSS pixels. Default 1, fine enough for small type. Larger cells give a chunkier, pixel-art mark.
- `effect?: LogoEffect` = `"none"` — Motion over the logo. Off under reduced motion. Default `"none"`.
- `period?: number` = `6` — Seconds per sweep. Default 6.
- `phase?: number` = `0` — Where in the sweep this logo starts, 0 to 1. Offsets logos in a row. Default 0.
- `ratio?: number` — Width over height. Default: the logo's own ratio, once it loads. Set it to reserve the space up front.
- `lazy?: boolean` = `true` — Load only when the logo nears the viewport. Turn it off inside a clipped, moving row, where logos only intersect once they slide in. Default `true`.

## divider
`import { Divider } from "@/components/dithercn/divider"`
Types: DividerOrientation, DividerProps

**DividerProps**
extends: Omit<ComponentProps<"div">, "children" | "color">
- `orientation?: DividerOrientation` = `"horizontal"` — Default `"horizontal"`.
- `label?: ReactNode` — Text in the middle of the rule, such as "or". Horizontal only.
- `thickness?: number` = `2` — Thickness in cells. Default 2.
- `fade?: number` = `0.6` — Share of each half that fades out, 0 to 1. Default 0.6.
- `strength?: number` = `0.6` — Densest dither level, at the middle of the rule. Default 0.6.
- `color?: DitherColor` = `"ink"` — Rule colour: a palette name or any CSS colour. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the rule. `gradient` fades through dither levels; the others fade by opacity. Default `"gradient"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `decorative?: boolean` — Hide the rule from assistive technology. Default `true` without a label.

## donut-chart
`import { DonutChart } from "@/components/dithercn/donut-chart"`
Types: DonutSlice, DonutFormat, DonutChartProps

**DonutChartProps**
extends: Omit<ComponentProps<"figure">, "children">
- `data: readonly DonutSlice[]` — The slices, drawn clockwise from 12 o'clock in this order.
- `label: string` — What the total counts, such as `"Requests today"`. Shown in the centre and used in the summary.
- `mode?: "donut" | "pie"` = `"donut"` — `donut`: a ring with the total in the middle. `pie`: full wedges, with a readout over the active one. Default `donut`.
- `fill?: FillVariant` = `"gradient"` — Texture of every slice: `gradient`, `dotted`, `hatched` or `solid`. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in each slice's colour behind it: `off`, `low` or `high`. Default `off`.
- `colors?: readonly DitherColor[]` — Colours by slice position, as palette names or CSS colours. A slice's own `color` wins.
- `size?: number` = `220` — Diameter in CSS pixels. Default 220.
- `thickness?: number` = `0.36` — Donut only: ring thickness as a share of the radius, 0.1 to 0.9. Default 0.36.
- `gap?: number` = `1` — Gap between slices, in dither cells. Default 1.
- `unit?: string` = `""` — Shown after every value, such as `" GB"`.
- `format?: DonutFormat` — How values are written. Default: whole numbers with separators.
- `legend?: boolean` = `true` — Show the legend. When false it stays available to screen readers. Default true.
- `interactive?: boolean` = `true` — Hover, keyboard focus and the legend spotlight. `false` for a decorative chart. Default true.
- `animate?: boolean` = `true` — Sweep the slices in clockwise on first view. Default true; always off under reduced motion.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `"bayer4"`.
- `cell?: number` — Dither cell in CSS pixels. Default `--dither-cell`.

## dot-map
`import { DotMap } from "@/components/dithercn/dot-map"`
Types: LatLon, DotMapMarker, DotMapArc, DotMapBounds, DotMapProps

**DotMapProps**
extends: Omit<ComponentProps<"div">, "children">
- `markers?: readonly DotMapMarker[]` = `NO_MARKERS` — Locations to mark.
- `arcs?: readonly DotMapArc[]` = `NO_ARCS` — Connections between locations.
- `accent?: DitherColor` = `"ink"` — Colour of markers, halos and arcs unless they set their own. Default `"ink"`.
- `columns?: number` = `160` — Dots across the full width. Default 160.
- `shape?: "square" | "round"` = `"square"` — Dot shape. Default `"square"`.
- `halo?: number` = `14` — Radius in degrees of the dithered glow each marker casts on the land around it. 0 turns it off. Default 14.
- `ocean?: number` = `0` — Share of sea cells with a faint dot, 0 to 1. Default 0.
- `bounds?: DotMapBounds` = `WORLD` — The region to draw. Default the inhabited world: 78°N to 56°S, all longitudes.
- `animate?: boolean` = `true` — Pulse the markers and run light along the arcs. Static under reduced motion. Default true.

## dropzone
`import { formatBytes, Dropzone, DropzoneFileList } from "@/components/dithercn/dropzone"`
Types: DropzoneRejectReason, DropzoneRejection, DropzoneFiles, DropzoneProps, DropzoneFileItem, DropzoneFileListProps

**DropzoneProps**
extends: Omit< ComponentProps<"div">, "title" | "color" | "children" | "onDrop" >
- `accept?: string` — File types, as the `accept` attribute of a file input: `"image/*,.pdf"`. Default: any.
- `maxSize?: number` — Largest file in bytes. Default: no limit.
- `maxFiles?: number` — Most files per drop or pick. Default: no limit, or 1 when `multiple` is false.
- `multiple?: boolean` = `true` — Take more than one file at a time. Default `true`.
- `disabled?: boolean` = `false` — Turn the zone off: no picker, no drops, greyed out. Default `false`.
- `onFilesChange?: (files: DropzoneFiles) => void` — Called after every drop or pick with the accepted and rejected files.
- `title?: ReactNode` — The heading. Default `"Drop files here"`, or `"Drop a file here"` for one.
- `description?: ReactNode` — The line under the title. Default: the accepted types, size and count.
- `browseLabel?: string` = `"Browse files"` — Text of the browse button. Default `"Browse files"`.
- `preview?: ReactNode` — Shown in place of the illustration, such as a preview of the chosen image. No links or buttons: the zone is a button.
- `name?: string` — Name for a hidden file input that holds the accepted files, so a surrounding form submits them.
- `color?: DitherColor` = `"ink"` — Colour of the border, glow and illustration: a palette name or any CSS colour. Default `"ink"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `radius?: number` = `16` — Corner radius in pixels, followed by the border. Default 16.
- `bloom?: Bloom` = `"low"` — A soft glow round the border in its colour. Default `"low"`.
- `animate?: boolean` = `true` — March the border and bob the illustration. Default `true`; off under reduced motion.
- `forceState?: "active" | "reject"` — Show the drag-over or reject look without a drag, for docs and design reviews.

**DropzoneFileListProps**
extends: Omit< ComponentProps<"ul">, "children" | "color" >
- `files: readonly DropzoneFileItem[]`
- `onRemove?: (id: string) => void` — Called with a file's id when its remove button is pressed. Without it there is no button.
- `color?: DitherColor` = `"ink"` — Colour of files in progress. Done files are green and failed ones red. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the progress fill. Default `"gradient"`.

## eclipse
`import { Eclipse } from "@/components/dithercn/eclipse"`
Types: EclipsePoint, EclipseProps

**EclipseProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" | "palette" >
- `center?: EclipsePoint` = `CENTRE` — Centre of the disc. Default `[0.5, 0.5]`.
- `size?: number` = `0.24` — Radius of the disc as a share of the box height. Default 0.24.
- `corona?: number` = `0.5` — How far the corona reaches past the rim, 0 to 1. Default 0.5.
- `light?: number` = `315` — Where the rim is brightest, in degrees as in CSS: 0 is the top. Default 315.
- `pulse?: number` = `0.5` — How much the glow breathes, 0 (steady) to 1. Default 0.5.
- `rimColor?: DitherColor` = `"--dither-ink"` — Colour of the rim and corona. Default `"--dither-ink"`.
- `skyColor?: DitherColor` = `"--dither-paper"` — Colour of the sky and the disc. Default `"--dither-paper"`.

## empty-state
`import { EmptyState } from "@/components/dithercn/empty-state"`
Types: EmptyStateIllustration, EmptyStateProps

**EmptyStateProps**
extends: Omit<ComponentProps<"div">, "title" | "color">
- `title: ReactNode` — The heading. Say what is empty, plainly.
- `description?: ReactNode` — One or two sentences: why it is empty and what to do next.
- `action?: ReactNode` — Buttons or links, under the text.
- `illustration?: EmptyStateIllustration` = `"box"` — The dithered object above the text: an open box, a magnifier, a folder or a ringed planet. Default `"box"`.
- `color?: DitherColor` = `"ink"` — Colour of the illustration: a palette name or any CSS colour. Default `"ink"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix: `bayer4` for crisp steps, `bayer8` for finer ones, `blue-noise` for grain. Default `"bayer4"`.
- `animate?: boolean` = `true` — Bob the object up and down a cell. Default `true`.
- `titleAs?: "h2" | "h3" | "h4"` — Heading level. Default `"h3"`.

## fire
`import { Fire } from "@/components/dithercn/fire"`
Types: FireEdge, FireProps

**FireProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `height?: number` = `0.55` — How far up the box the tallest tongues reach, 0.1 to 1. Default 0.55.
- `scale?: number` = `1` — Width of the tongues. Higher values make more, narrower ones. Default 1.
- `spread?: number` = `1` — How much of the edge burns, 0.1 to 1. Below 1 it gathers into one fire in the middle, tallest at its centre. Default 1.
- `wind?: number` = `0.15` — Sideways lean. Negative leans left, positive right, -1 to 1. Default 0.15.
- `embers?: number` = `1` — How many embers drift up above the flames, 0 (none) to 3. Default 1.
- `intensity?: number` = `1` — The brightest tone, 0 to 1. Lower it to sit text on top. Default 1.
- `edge?: FireEdge` = `"bottom"` — The edge the fire burns along. Default `"bottom"`.

## flow-field
`import { FlowField } from "@/components/dithercn/flow-field"`
Types: FlowFieldVariant, FlowFieldProps

**FlowFieldProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `variant?: FlowFieldVariant` = `"streaks"` — How the wind is drawn. Default `"streaks"`.
- `density?: number` = `1` — How tightly the streamlines pack. 1 is the default spacing; 2 packs twice as many in.
- `trail?: number` = `0.55` — Length of each streak's fading tail, as a share of the gap between streaks, 0.1 to 1. Default 0.55.
- `turbulence?: number` = `1` — How much the wind meanders and curls into eddies, 0 (a straight, steady wind) to 2. Default 1.
- `scale?: number` = `1` — Size of the swirls. Higher values pack more, smaller ones in. Default 1.
- `angle?: number` = `70` — Direction the wind blows towards, in degrees as in CSS: 0 points up, 90 right. Default 70.
- `intensity?: number` = `1` — The brightest tone, 0 to 1. Lower it to sit text on top. Default 1.

## galaxy
`import { Galaxy } from "@/components/dithercn/galaxy"`
Types: GalaxyPoint, GalaxyDirection, GalaxyProps

**GalaxyProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `arms?: number` = `DEFAULTS.arms` — How many spiral arms, 2 to 5. Default 2.
- `twist?: number` = `DEFAULTS.twist` — How tightly the arms wind, 0.3 (open) to 2 (tight). Default 1.
- `tilt?: number` = `DEFAULTS.tilt` — How far the disc leans away, in degrees: 0 is face-on, 80 nearly edge-on. Default 55.
- `angle?: number` = `DEFAULTS.angle` — Direction of the disc's long axis, in degrees as in CSS: 0 is up, 90 right. Default 70.
- `direction?: GalaxyDirection` = `"clockwise"` — Which way the disc turns. Default `"clockwise"`.
- `center?: GalaxyPoint` = `CENTRE` — Centre of the galaxy. Default `[0.5, 0.5]`.
- `size?: number` = `DEFAULTS.size` — Radius of the galaxy, out to its arm tips, as a share of the box's shorter side. Default 0.48.
- `dust?: number` = `DEFAULTS.dust` — Strength of the dark dust lanes, 0 to 1. Default 0.8.
- `stars?: number` = `DEFAULTS.stars` — How many background stars, 0 to 3. Default 1.
- `colorField?: boolean` = `false` — Colour the dots by place instead of brightness: the last palette colour at the core, the first ink colour along the arms, and a random one for each background star. Give it three or more colours, such as `["--dither-paper", "blue", "orange"]`. Default `false`.

## gauge
`import { Gauge } from "@/components/dithercn/gauge"`
Types: GaugeVariant, GaugeProps

**GaugeProps**
extends: Omit<ComponentProps<"div">, "children">
- `value: number` — The reading, between `min` and `max`.
- `label: string` — What is measured. Shown under the value and used as the accessible name.
- `min?: number` = `0` — Default 0.
- `max?: number` = `100` — Default 100.
- `variant?: GaugeVariant` = `"half"` — Arc shape. Default `"half"`.
- `size?: number` = `220` — Width of the gauge in CSS pixels. Default 220.
- `segments?: number` — Number of blocks the arc is split into. Default 28 (half), 36 (dial), 48 (ring).
- `unit?: string` = `""` — Shown after the value, such as `"%"` or `" ms"`.
- `format?: Intl.NumberFormatOptions` = `{ maximumFractionDigits: 1 }` — `Intl.NumberFormat` options for the value. Default: up to one decimal.
- `showRange?: boolean` = `variant !== "ring"` — Show `min` and `max` under the ends of the arc. Default true, except for `ring`.
- `trackColor?: DitherColor` — Colour of the empty track, drawn faint. Default: `color`.
- `fill?: FillVariant` = `"gradient"` — Texture of the filled blocks. `gradient`: the block at the value is solid and each one behind it a step lighter. `dotted`, `hatched` and `solid` fill evenly, with the block at the value solid. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in `color` behind the filled blocks: `off`, `low` or `high`. Default `off`.
- `animate?: boolean` = `true` — Fill the blocks in one by one on mount. Default true; off under reduced motion.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default `--dither-cell`.

## halftone
`import { Halftone } from "@/components/dithercn/halftone"`
Types: HalftonePoint, HalftoneSource, HalftoneChannels, HalftoneInk, HalftoneProps

**HalftoneProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" | "matrix" | "palette" | "levels" > & HalftoneSource & HalftoneInk
- `source?: "noise"` = `"noise"` — Soft, slowly drifting clouds.
- `center?: never` = `CENTRE`
- `radius?: never` = `1`
- `direction?: never` = `0`
- `channels?: never`
- `background?: DitherColor` = `"--dither-paper"` — Colour behind the dots. `"transparent"` lays the screen over whatever is underneath. Default `"--dither-paper"`.
- `size?: number` = `10` — Distance between dot centres in CSS pixels. Default 10.
- `angle?: number` = `45` — Screen angle in degrees. Extra channels add 30° each. Default 45.
- `scale?: number` = `1` — Size of the noise clouds. Noise source only. Default 1.
- `intensity?: number` = `0.9` — Size of the largest dot, 0 to 1. At 1 the biggest dots just touch. Default 0.95.
- `drift?: number` = `1` — How fast the screen slides along its angle, so dots swell and shrink as they cross the source. 0 holds it still. Default 1.

## heatmap
`import { Heatmap } from "@/components/dithercn/heatmap"`
Types: HeatmapDatum, CalendarHeatmapProps, MatrixHeatmapProps, HeatmapProps

**CalendarHeatmapProps** — One square per day, one column per week.
extends: extends HeatmapShared
- `mode?: "calendar"`
- `data: readonly HeatmapDatum[]` — Values by day. Days without an entry count as 0.
- `weeks?: number` — Weeks shown, ending with the latest day in `data`. On narrow screens the oldest drop off. Default 53.
- `weekStart?: 0 | 1` — First row: 0 Sunday, 1 Monday. Default 0.
- `rows?: never`
- `columns?: never`
- `steps?: number` — How many densities values map to, above empty, 2 to 6. With 4 the squares step through dots, a checkerboard, a hollow frame and solid. Default 4.
- `max?: number` — The value drawn solid; larger values draw solid too. Default: the largest value.
- `unit?: string | { one: string; other: string }` — What a value counts, for the readout: `"deploy"` or `{ one: "deploy", other: "deploys" }`.
- `color?: DitherColor` = `"ink"` — Ink colour: a palette name or any CSS colour. Default `ink`.
- `bloom?: Bloom` = `"off"` — Soft glow in the ink colour behind the densest squares: `off`, `low` or `high`. Default `off`.
- `cell?: number` — Largest dither cell in CSS px; each square is 4×4 cells. Shrinks to 2 to fit. Default `--dither-cell`.
- `legend?: boolean` = `true` — Show the Less/More scale. Default true.
- `interactive?: boolean` = `true` — Hover and keyboard readout, and the legend spotlight. `false` for decoration. Default true.
- `animate?: boolean` = `true` — Squares ripple in from the left on first view. Default true; off under reduced motion.

**MatrixHeatmapProps** — A grid of values, such as weekday by hour.
extends: extends HeatmapShared
- `mode: "matrix"`
- `data: readonly (readonly number[])[]` — Values by row, then column: `data[row][column]`. Missing values draw nothing.
- `rows: readonly string[]` — Row labels, top to bottom.
- `columns: readonly string[]` — Column labels, left to right. Only as many as fit are shown.
- `weeks?: never`
- `weekStart?: never`
- `steps?: number` — How many densities values map to, above empty, 2 to 6. With 4 the squares step through dots, a checkerboard, a hollow frame and solid. Default 4.
- `max?: number` — The value drawn solid; larger values draw solid too. Default: the largest value.
- `unit?: string | { one: string; other: string }` — What a value counts, for the readout: `"deploy"` or `{ one: "deploy", other: "deploys" }`.
- `color?: DitherColor` = `"ink"` — Ink colour: a palette name or any CSS colour. Default `ink`.
- `bloom?: Bloom` = `"off"` — Soft glow in the ink colour behind the densest squares: `off`, `low` or `high`. Default `off`.
- `cell?: number` — Largest dither cell in CSS px; each square is 4×4 cells. Shrinks to 2 to fit. Default `--dither-cell`.
- `legend?: boolean` = `true` — Show the Less/More scale. Default true.
- `interactive?: boolean` = `true` — Hover and keyboard readout, and the legend spotlight. `false` for decoration. Default true.
- `animate?: boolean` = `true` — Squares ripple in from the left on first view. Default true; off under reduced motion.

**HeatmapProps**
extends: Omit<ComponentProps<"div">, "children"> & CalendarHeatmapProps | MatrixHeatmapProps
- `mode?: "calendar"`
- `data: readonly HeatmapDatum[]` — Values by day. Days without an entry count as 0.
- `weeks?: number` — Weeks shown, ending with the latest day in `data`. On narrow screens the oldest drop off. Default 53.
- `weekStart?: 0 | 1` — First row: 0 Sunday, 1 Monday. Default 0.
- `rows?: never`
- `columns?: never`
- `steps?: number` — How many densities values map to, above empty, 2 to 6. With 4 the squares step through dots, a checkerboard, a hollow frame and solid. Default 4.
- `max?: number` — The value drawn solid; larger values draw solid too. Default: the largest value.
- `unit?: string | { one: string; other: string }` — What a value counts, for the readout: `"deploy"` or `{ one: "deploy", other: "deploys" }`.
- `bloom?: Bloom` = `"off"` — Soft glow in the ink colour behind the densest squares: `off`, `low` or `high`. Default `off`.
- `cell?: number` — Largest dither cell in CSS px; each square is 4×4 cells. Shrinks to 2 to fit. Default `--dither-cell`.
- `legend?: boolean` = `true` — Show the Less/More scale. Default true.
- `interactive?: boolean` = `true` — Hover and keyboard readout, and the legend spotlight. `false` for decoration. Default true.
- `animate?: boolean` = `true` — Squares ripple in from the left on first view. Default true; off under reduced motion.

## horizon
`import { Horizon } from "@/components/dithercn/horizon"`
Types: HorizonProps

**HorizonProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" | "palette" >
- `horizon?: number` = `0.28` — Height of the horizon's highest point from the bottom, 0 to 1. Default 0.28.
- `curve?: number` = `0.6` — How round the planet is, 0 (nearly flat) to 1 (a small globe). Default 0.6.
- `glow?: number` = `1` — Strength of the glow above the horizon, 0 to 1. Default 1.
- `aurora?: number` = `1` — How much the glow ripples into aurora curtains, 0 (a smooth band) to 1. Default 1.
- `stars?: number` = `1` — How many stars in the sky, 0 to 3. Default 1.
- `glowColor?: DitherColor` = `"--dither-ink"` — Colour of the glow, rim and stars. Default `"--dither-ink"`.
- `skyColor?: DitherColor` = `"--dither-paper"` — Colour of the sky and the planet. Default `"--dither-paper"`.

## image-compare
`import { ImageCompare } from "@/components/dithercn/image-compare"`
Types: CompareSide, ImageCompareProps

**ImageCompareProps**
extends: Omit< ComponentProps<"div">, "children" | "defaultValue" | "onChange" >
- `src: string` — Image URL. Cross-origin images need CORS headers.
- `alt: string` — Describes the image.
- `before?: CompareSide` = `{ kind: "dither" }` — The left side. Default `{ kind: "dither" }`.
- `after?: CompareSide` = `{ kind: "original" }` — The right side. Default `{ kind: "original" }`.
- `beforeLabel?: string` — Label on the left side. Default from the side: "Dithered" or "Original".
- `afterLabel?: string` — Label on the right side.
- `labels?: boolean` = `true` — Show the corner labels. Default `true`.
- `value?: number` — Divider position from the left, 0 to 100. Makes the slider controlled.
- `defaultValue?: number` = `50` — Starting position when uncontrolled. Default 50.
- `onValueChange?: (value: number) => void` — Called with the new position while dragging or on key presses.
- `hint?: boolean` = `true` — Nudge the divider once when the image first comes into view, so it reads as draggable. Off under reduced motion. Default `true`.
- `ratio?: number` — Width over height. Default: the image's own ratio.
- `fit?: ImageFit` = `"cover"` — How the image fills its box. Default `"cover"`.

## line-chart
`import { LineChart } from "@/components/dithercn/line-chart"`
Types: Accessor, ValueFormat, LineSeries, LineChartProps

**LineChartProps**
extends: extends Omit<ComponentProps<"div">, "children">, ChartStyleProps
- `data: readonly T[]` — One entry per point along the x axis, in order.
- `x: Accessor<T, string | number>` — Key (or function) for the x axis label, such as a date or month.
- `series: NonEmpty<LineSeries<T>>` — One or more lines, each with an optional range band.
- `markers?: "all" | "last" | "none"` = `"last"` — Point markers: on every point, on the `last` only, or `none`. Default `last`.
- `zero?: boolean` = `false` — Start the value axis at zero. Default false: it fits the data.
- `height?: number` = `240` — Height in px, axes included. Default 240.
- `curve?: "smooth" | "linear"` = `"smooth"` — `smooth` (monotone, never overshoots) or `linear`. Default `smooth`.
- `level?: number` = `0.25` — Gradient only: coverage of the range bands, 0 to 1. Default 0.25.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix of the bands. Default `bayer4`.
- `cell?: number` — Dither cell in px. Default `--dither-cell`.
- `axes?: boolean` = `true` — Show the y and x axes. Default true.
- `tooltip?: boolean` = `true` — Show the readout while scrubbing. Default true.
- `legend?: boolean` — Show a legend. Default: when there are two or more series.
- `format?: ValueFormat` — How values are written on the axis, in the readout and in the table: `Intl.NumberFormat` options or a function. Default compact (1.2K).

## loader
`import { Loader } from "@/components/dithercn/loader"`
Types: LoaderVariant, LoaderSize, LoaderProps

**LoaderProps**
extends: Omit<ComponentProps<"div">, "children" | "color">
- `variant?: LoaderVariant` = `"ring"` — The animation. Default `"ring"`.
- `size?: LoaderSize` = `"md"` — Height in pixels: 24, 40 or 64. Dots are twice as wide, the bar three times. Default `"md"`.
- `label?: string` = `"Loading"` — What a screen reader announces. Default `"Loading"`.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the loader's colour. Default `"off"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `cell?: number` — Size of one dither cell in CSS pixels. Default 2 (1 at `sm`).
- `speed?: number` = `1` — Speed multiplier. Default 1.

## logo-marquee
`import { LogoMarquee } from "@/components/dithercn/logo-marquee"`
Types: MarqueeLogo, MarqueeFade, LogoLayout, LogoMarqueeProps

**LogoMarqueeProps**
extends: Omit<ComponentProps<"div">, "children"> & LogoLayout & Pick< DitheredLogoProps, | "color" | "tone" | "fill" | "outline" | "floor" | "matrix" | "cell" | "effect" | "period" >
- `variant?: "marquee"` — A single row that scrolls sideways.
- `speed?: number` — Scroll speed in CSS pixels per second. Default 32.
- `direction?: "left" | "right"` — Which way the row moves. Default `"left"`.
- `fade?: MarqueeFade` — How the ends fade out: a smooth mask, a dithered one, or a hard edge. Both masks work on any background. Default `"soft"`.
- `fadeWidth?: number` — Width of each end's fade in CSS pixels. Default 96.
- `pauseButton?: boolean` — A small pause button that appears on hover and keyboard focus, so anyone can stop the motion. Default `true`.
- `logos: readonly MarqueeLogo[]` — The logos, in order.
- `label?: string` = `"Logos"` — Names the list for screen readers. Default `"Logos"`.
- `logoHeight?: number` = `28` — Logo height in CSS pixels. Default 28.
- `gap?: number` = `64` — Space between logos in the row, in CSS pixels. Default 64.

## mesh-gradient
`import { MeshGradient } from "@/components/dithercn/mesh-gradient"`
Types: MeshGradientProps

**MeshGradientProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `blobs?: 3 | 4 | 5` = `4` — How many colour blobs drift across the box, 3 to 5. Default 4.
- `size?: number` = `0.6` — Size of each blob, as a share of the box height. Default 0.6.

## metaballs
`import { Metaballs } from "@/components/dithercn/metaballs"`
Types: MetaballsProps

**MetaballsProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `variant?: "solid" | "rings"` = `"solid"` — Solid shaded blobs with a soft glow, or rings of contour lines around them. Default `"solid"`.
- `count?: number` = `5` — How many blobs, 2 to 8. Default 5.
- `size?: number` = `1` — Size of the blobs. Default 1.

## moire
`import { Moire } from "@/components/dithercn/moire"`
Types: MoirePoint, MoireVariant, MoireMask, MoireProps

**MoireProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `variant?: MoireVariant` = `"lines"` — The two gratings laid over each other. Default `"lines"`.
- `pitch?: number` = `4` — Spacing of each grating's lines, in whole dither cells, 3 to 12 (4 to 12 for `"mesh"`). Default 4.
- `bands?: number` = `3` — Roughly how many interference bands cross the box, 1 to 8. Fewer bands are bigger. Lines and mesh turn the gratings further apart for more; rings move their centres further apart. Default 3.
- `angle?: number` = `30` — Direction of the lines in degrees, as in CSS: 0 runs up, 90 across. For rings, the direction from one ring centre to the other. Default 30.
- `center?: MoirePoint` = `CENTRE` — The point the gratings turn around, or the midpoint between the ring centres. Default `[0.5, 0.5]`.
- `drift?: number` = `1` — How fast the gratings slide against each other, so the bands sweep across the box. 0 stops the slide; the bands still turn and breathe. Default 1.
- `warp?: number` = `0.6` — How much the second grating bends, so the bands curve and twist instead of running straight, 0 (flat) to 2. Default 0.6.
- `mask?: MoireMask` = `"none"` — Fade it out where text sits. Default `"none"`.
- `colors?: readonly [DitherColor, ...DitherColor[]]` — Colour each interference band from this list in turn, instead of by the palette. Lines where the gratings cross take the band's colour, the rest a tint of it.

## noise-field
`import { NoiseField } from "@/components/dithercn/noise-field"`
Types: NoiseFieldMask, NoiseFieldVariant, NoiseFieldProps

**NoiseFieldProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `highlight?: DitherColor` — A third colour for the brightest peaks. Default: none, so two tones.
- `background?: DitherColor` = `"--dither-paper"` — The paper behind. Default `"--dither-paper"`.
- `variant?: NoiseFieldVariant` = `"smoke"` — The shape of the texture. Default `"smoke"`.
- `scale?: number` = `1.3` — Size of the features. Higher values give smaller, busier noise. Default 1.3.
- `warp?: number` = `1.7` — How far the noise folds back on itself, 0 (plain fbm) to 4. Default 1.7.
- `detail?: number` = `4` — Octaves of noise, 1 (blobs) to 6 (fine grain on top). Default 4.
- `contrast?: number` = `1.2` — Contrast of the texture. 1 is soft; 2 and up give hard-edged islands. Default 1.2.
- `coverage?: number` = `0` — Shifts how much of the box is inked, -0.5 (sparse) to 0.5 (dense). Default 0.
- `intensity?: number` = `0.9` — Brightest tone the field reaches, 0 to 1. Default 0.9.
- `bands?: number` = `8` — Lines per unit of height for `contours`, stripes for `marble`, 2 to 24. Default 8.
- `angle?: number` = `90` — Direction the texture drifts in, in degrees. 0 is right, 90 up. Default 90.
- `flow?: number` = `1` — How fast it drifts along `angle`, 0 to 4. Default 1.
- `invert?: boolean` = `false` — Swap paper and ink. Default `false`.
- `mask?: NoiseFieldMask` = `"none"` — Fade the field out where text sits. Default `"none"`.
- `maskSize?: number` = `0.5` — How much of the box the mask clears, 0 to 1. Default 0.5.

## not-found
`import { NotFound } from "@/components/dithercn/not-found"`
Types: NotFoundProps

**NotFoundProps**
extends: Omit< ComponentProps<"section">, "title" | "color" >
- `code?: string` = `"404"` — The big code. Default `"404"`.
- `title?: ReactNode` = `"Page not found"` — The heading. Default `"Page not found"`.
- `description?: ReactNode` = `"The link may be broken, or the page may have moved."` — A sentence under the heading.
- `detail?: ReactNode` — A short mono line under the text, such as the path that was requested.
- `actions?: ReactNode` — Buttons or links, such as a way home.
- `titleAs?: "h1" | "h2"` — Heading level. Use `"h1"` on a page of its own. Default `"h1"`.
- `color?: DitherColor` = `"ink"` — A palette name or any CSS colour. Default `"ink"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the digit faces. Default `"gradient"`.
- `bloom?: Bloom` = `"off"` — A soft glow in the code's colour. Default `"off"`.
- `cell?: number` = `4` — Size of one dither cell in CSS pixels. Default 4.
- `depth?: number` = `4` — Depth of the extruded side in cells. 0 for flat digits. Default 4.
- `animate?: boolean` = `true` — Print the digits in on mount and sweep light across them. Default `true`.

## plasma
`import { Plasma } from "@/components/dithercn/plasma"`
Types: PlasmaProps

**PlasmaProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `scale?: number` = `1` — Size of the blobs. Higher values pack more of them in. Default 1.
- `warp?: number` = `0.3` — How far slow noise bends the interference pattern, 0 to 1. Default 0.3.
- `bands?: number` = `1.5` — How many times the colours cycle across one wave. Default 1.5.
- `intensity?: number` = `1` — The brightest tone, 0 to 1. Lower it to sit text on top. Default 1.

## progress-bar
`import { ProgressBar } from "@/components/dithercn/progress-bar"`
Types: ProgressBarSize, ProgressPart, SingleProgressProps, StackedProgressProps, ProgressBarProps

**SingleProgressProps** — One value from 0 to `max`, or indeterminate when `value` is left out.
extends: extends ProgressShared
- `value?: number | null` — Progress from 0 to `max`. Leave it out (or pass null) for an indeterminate bar.
- `parts?: never`
- `unit?: never` = `""`
- `label: string` — What is in progress. Shown above the bar and used as its accessible name.
- `max?: number` = `100` — The value that means done (or the capacity, for parts). Default 100.
- `valueText?: string` — Text for the readout and screen readers. Default: the percentage.
- `hideLabel?: boolean` = `false` — Keep the label and readout for screen readers only. Default false.
- `size?: ProgressBarSize` = `"md"` — Bar height: 2, 4 or 6 cells. Default `"md"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the fill: `gradient` (densest at the leading edge), `dotted`, `hatched` or `solid`. Default `gradient`.
- `color?: DitherColor` = `"ink"` — Colour of the fill and track: a palette name or any CSS colour. Default `ink`.
- `bloom?: Bloom` = `"off"` — Soft glow in the fill's colour: `off`, `low` or `high`. Default `off`.
- `segments?: number` — Split the bar into this many blocks with a one-cell gap, like a step meter. Default: one continuous bar.
- `animate?: boolean` = `true` — Grow to the value on mount and ease between values. Default true; off under reduced motion.
- `cell?: number` — Dither cell in CSS pixels. Default `--dither-cell`.

**StackedProgressProps** — Several parts stacked left to right, with a legend under the bar.
extends: extends ProgressShared
- `parts: readonly ProgressPart[]` — The parts, left to right. Their sum is the total against `max`.
- `unit?: string` = `""` — Shown after each part's value in the legend, such as `" GB"`.
- `value?: never`
- `label: string` — What is in progress. Shown above the bar and used as its accessible name.
- `max?: number` = `100` — The value that means done (or the capacity, for parts). Default 100.
- `valueText?: string` — Text for the readout and screen readers. Default: the percentage.
- `hideLabel?: boolean` = `false` — Keep the label and readout for screen readers only. Default false.
- `size?: ProgressBarSize` = `"md"` — Bar height: 2, 4 or 6 cells. Default `"md"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the fill: `gradient` (densest at the leading edge), `dotted`, `hatched` or `solid`. Default `gradient`.
- `color?: DitherColor` = `"ink"` — Colour of the fill and track: a palette name or any CSS colour. Default `ink`.
- `bloom?: Bloom` = `"off"` — Soft glow in the fill's colour: `off`, `low` or `high`. Default `off`.
- `segments?: number` — Split the bar into this many blocks with a one-cell gap, like a step meter. Default: one continuous bar.
- `animate?: boolean` = `true` — Grow to the value on mount and ease between values. Default true; off under reduced motion.
- `cell?: number` — Dither cell in CSS pixels. Default `--dither-cell`.

**ProgressBarProps**
extends: Omit<ComponentProps<"div">, "children"> & SingleProgressProps | StackedProgressProps
- `value?: number | null` — Progress from 0 to `max`. Leave it out (or pass null) for an indeterminate bar.
- `parts?: never`
- `unit?: never` = `""`
- `label: string` — What is in progress. Shown above the bar and used as its accessible name.
- `max?: number` = `100` — The value that means done (or the capacity, for parts). Default 100.
- `valueText?: string` — Text for the readout and screen readers. Default: the percentage.
- `hideLabel?: boolean` = `false` — Keep the label and readout for screen readers only. Default false.
- `size?: ProgressBarSize` = `"md"` — Bar height: 2, 4 or 6 cells. Default `"md"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the fill: `gradient` (densest at the leading edge), `dotted`, `hatched` or `solid`. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in the fill's colour: `off`, `low` or `high`. Default `off`.
- `segments?: number` — Split the bar into this many blocks with a one-cell gap, like a step meter. Default: one continuous bar.
- `animate?: boolean` = `true` — Grow to the value on mount and ease between values. Default true; off under reduced motion.
- `cell?: number` — Dither cell in CSS pixels. Default `--dither-cell`.

## radar-chart
`import { RadarChart } from "@/components/dithercn/radar-chart"`
Types: NonEmpty, RadarSeries, RadarFormat, RadarChartProps

**RadarChartProps**
extends: Omit<ComponentProps<"div">, "children">
- `axes: NonEmpty<string>` — Axis labels, clockwise from 12 o'clock. Three or more read best.
- `series: NonEmpty<RadarSeries>` — One or more series, drawn in order (later ones on top).
- `max?: number` — The value at the outer ring. Default: a round number above the largest value.
- `rings?: number` = `4` — Grid rings, which also set the steps of the gradient fill. Default 4.
- `grid?: "polygon" | "circle"` = `"polygon"` — Grid shape: straight-edged `polygon` or round `circle`. Default `polygon`.
- `fill?: FillVariant` = `"gradient"` — Texture of every series: `gradient`, `dotted`, `hatched` or `solid`. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in each series' colour behind it: `off`, `low` or `high`. Default `off`.
- `colors?: readonly DitherColor[]` — Colours by series position. A series' own `color` wins.
- `size?: number` = `360` — Largest width and height in CSS pixels; it shrinks to fit its container. Default 360.
- `format?: RadarFormat` — How values are written. Default compact, as in 1.2K.
- `legend?: boolean` — Show the legend. Default: when there are two or more series.
- `interactive?: boolean` = `true` — Hover and keyboard scrubbing around the axes, and the legend spotlight. `false` for decoration. Default true.
- `animate?: boolean` = `true` — Grow out from the centre on first view. Default true; off under reduced motion.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `"bayer4"`.
- `cell?: number` — Dither cell in CSS pixels. Default `--dither-cell`.

## rain
`import { Rain } from "@/components/dithercn/rain"`
Types: RainProps

**RainProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `drops?: number` = `1` — How many drops are on the glass, 0 (dry glass) to 2. Scales the beads and the drops that slide. Default 1.
- `glow?: number` = `1` — How bright the city lights behind the glass are, 0 to 2. Default 1.
- `scale?: number` = `1` — Size of the lights behind the glass. Higher values make more, smaller ones. Default 1.
- `fade?: number` = `0` — How far the drops clear and the lights dim in the middle of the box, 0 to 1, to make room for text. Default 0.

## retro-grid
`import { RetroGrid } from "@/components/dithercn/retro-grid"`
Types: RetroGridProps

**RetroGridProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `horizon?: number` = `0.42` — Height of the horizon, 0 (bottom) to 1 (top). Default 0.42.
- `sun?: number` = `0.4` — Size of the sun as a share of the box height. 0 hides it. Default 0.4.
- `columns?: number` = `12` — How many grid squares across the front of the floor in a 16:10 box. Narrower boxes show fewer. Default 12.

## ridgelines
`import { Ridgelines } from "@/components/dithercn/ridgelines"`
Types: RidgelinesProps

**RidgelinesProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `lines?: number` = `32` — How many lines, 6 to 64. Default 32.
- `amplitude?: number` = `1` — Height of the peaks. 1 is the default; 2 is twice as tall. Default 1.
- `spread?: number` = `0.5` — Width of the peaked band in the middle, as a share of the box, 0.1 to 1. Default 0.5.
- `shade?: number` = `0.25` — Faint tone under the raised peaks, 0 to 0.5. 0 keeps only the lines. Default 0.25.

## ripples
`import { Ripples } from "@/components/dithercn/ripples"`
Types: RipplesSource, RipplesProps

**RipplesProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `sources?: readonly RipplesSource[]` = `DEFAULT_SOURCES` — Where the rings start, as fractions of the box from the top left. One to four points; rings from different points cross and interfere. Default `[[0.28, 0.38], [0.74, 0.66]]`.
- `rings?: number` = `12` — How many rings fit in the height of the box. Default 12.
- `decay?: number` = `1` — How quickly the rings fade away from their source. 0 keeps them strong across the box. Default 1.
- `intensity?: number` = `1` — The brightest tone, 0 to 1. Lower it to sit text on top. Default 1.

## scramble-text
`import { SCRAMBLE_MODES, SCRAMBLE_TRIGGERS, SCRAMBLE_CARETS, SCRAMBLE_MONO, SCRAMBLE_HEX, ScrambleText } from "@/components/dithercn/scramble-text"`
Types: ScrambleMode, ScrambleTrigger, ScrambleCaret, ScrambleTextTag, ScrambleTextProps

**ScrambleTextProps**
extends: Omit< HTMLAttributes<HTMLElement>, "children" | "color" >
- `children: string` — The final text. It is what screen readers, search and copy see.
- `as?: ScrambleTextTag` — The element to render. Default `"span"`.
- `trigger?: ScrambleTrigger` = `"in-view"` — When to play. `"hover"` plays when the closest link or button (or the text itself) is hovered or focused. Default `"in-view"`.
- `mode?: ScrambleMode` = `"dither"` — How unsettled characters look. Default `"dither"`.
- `characters?: string` — Glyphs to cycle through. Default: the letters of the text itself, so the scramble stays in the same typeface and voice.
- `color?: DitherColor` = `"ink"` — Colour of blocks, glyphs and the caret: a palette name or any CSS colour. Settled letters fade from it to the text colour. Default `"ink"`.
- `duration?: number` = `520` — Milliseconds one character takes to resolve. Default 520.
- `stagger?: number` = `34` — Milliseconds between one character starting and the next. Default 34.
- `delay?: number` = `0` — Milliseconds before the first character starts. Default 0.
- `speed?: number` = `1` — Multiplies every timing: 2 plays twice as fast. Default 1.
- `rate?: number` = `20` — Glyph changes per second while a character is unsettled. Default 20.
- `caret?: ScrambleCaret` = `"none"` — A caret at the leading edge. Default `"none"`.
- `cell?: number` — Dither cell in CSS pixels. Default: about 1/22 of the font size, at least 1.
- `onComplete?: () => void` — Called when every character has settled.

## scroll-reveal-image
`import { ScrollRevealImage } from "@/components/dithercn/scroll-reveal-image"`
Types: ScrollRevealImageProps

**ScrollRevealImageProps**
extends: Omit<ComponentProps<"div">, "children"> & DitherLook
- `src: string` — Image URL. Cross-origin images need CORS headers.
- `alt: string` — Describes the image. Pass `""` for a decorative image.
- `end?: "photo" | "dither"` = `"photo"` — Where the reveal ends: the photo itself, or the finest dither. Default `"photo"`.
- `coarsest?: number` = `24` — How many cells wide the first, coarsest blocks are. Default 24.
- `start?: number` = `1` — Where the image's top edge is when the reveal starts, as a share of the scroll area's height from the top. 1 is the bottom edge. Default 1.
- `finish?: number` = `0.3` — Where the top edge is when the reveal finishes. Default 0.3.
- `scrollRoot?: RefObject<HTMLElement | null>` — The element that scrolls, if not the page. The reveal measures against its box instead of the viewport.
- `progress?: number` — Set the progress yourself, 0 to 1, instead of following the scroll.
- `onProgressChange?: (progress: number) => void` — Called when the scroll progress changes, 0 to 1.
- `ratio?: number` — Width over height. Default: the image's own ratio.

## silk
`import { Silk } from "@/components/dithercn/silk"`
Types: SilkProps

**SilkProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `folds?: number` = `6` — How many folds cross the box. Default 6.
- `angle?: number` = `110` — Direction the folds run, in degrees as in CSS: 90 runs them left to right. Default 110.
- `sheen?: number` = `0.6` — How narrow and bright the highlights on each fold are, 0 to 1. Default 0.6.
- `intensity?: number` = `1` — The brightest tone, 0 to 1. Lower it to sit text on top. Default 1.

## skeleton
`import { Skeleton } from "@/components/dithercn/skeleton"`
Types: SkeletonAnimation, SkeletonShape, SkeletonProps

**SkeletonProps**
extends: Omit<ComponentProps<"div">, "children" | "color"> & SkeletonShape
- `shape?: "block"` — A rectangle. Size it with `className`.
- `lines?: never`
- `size?: never`
- `color?: DitherColor` = `"grey"` — A palette name or any CSS colour. Default `"grey"`.
- `fill?: FillVariant` = `"gradient"` — Texture of the resting layer: a Bayer ramp from the left, a dot lattice, diagonals, or a flat tint. Default `"gradient"`.
- `animation?: SkeletonAnimation` = `"sweep"` — `sweep` runs a dense band across; `pulse` steps the dither up and down through its levels; `none` holds still. Default `"sweep"`.
- `cell?: number` = `2` — Size of one dither cell in CSS pixels. Default 2.
- `duration?: number` = `1.8` — Seconds for one sweep or pulse, including the pause after it. Default 1.8.
- `delay?: number` = `0` — Seconds to wait before the first sweep. Default 0.

## smoke
`import { Smoke } from "@/components/dithercn/smoke"`
Types: SmokeProps

**SmokeProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `scale?: number` = `1` — Size of the billows. Higher values make more, smaller ones. Default 1.
- `height?: number` = `0.8` — How high the smoke climbs before it thins out, 0 to 1. Default 0.8.
- `wind?: number` = `0.2` — Sideways wind. Negative blows left, positive right. Default 0.2.
- `density?: number` = `1` — How thick the smoke is, 0 to 1.5. Default 1.

## sparkline
`import { Sparkline } from "@/components/dithercn/sparkline"`
Types: SparklineProps

**SparklineProps**
extends: extends Omit< ComponentProps<"span">, "children" >
- `data: readonly number[]` — Values in order, oldest first.
- `label: string` — What the trend shows, such as "Revenue, last 30 days". Starts the accessible summary.
- `height?: number` = `32` — Height in px. Default 32. The width follows the element, so size it with `className`.
- `color?: DitherColor` = `"ink"` — Colour: a palette name (`"green"`) or any CSS colour. Default `ink`.
- `area?: boolean` = `true` — Fill under the line. Default true.
- `fill?: FillVariant` — Texture of the fill. `gradient` is densest just under the line. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in `color` under the line and fill: `off`, `low` or `high`. Default `off`.
- `interactive?: boolean` = `false` — Scrub with the pointer or arrow keys to read single values. Default false: a sparkline is usually a glance, not a tool.
- `animate?: boolean` = `true` — Entrance motion. Default true; always off under reduced motion.
- `dot?: boolean` = `true` — Dot on the latest value. Default true.
- `level?: number` = `0.5` — Gradient only: coverage of the fill just under the line, 0 to 1. Default 0.5.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `bayer4`.
- `cell?: number` — Dither cell in px. Default 2, a step finer than `--dither-cell`.
- `domain?: readonly [number, number]` — The value range the height covers, as `[min, max]`. Default: the data's own range. Give a row of sparklines one domain to compare them.
- `format?: Intl.NumberFormatOptions` = `COMPACT` — Formats values in the summary and the readout. Default compact (1.2K).

## starfield
`import { Starfield } from "@/components/dithercn/starfield"`
Types: StarfieldProps

**StarfieldProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `density?: number` = `1` — How many stars, 0 to 2. Default 1.
- `twinkle?: number` = `0.6` — How much each star pulses, 0 (steady) to 1. Default 0.6.
- `angle?: number` = `270` — Direction the stars drift, in degrees as in CSS: 0 is up, 90 right. Default 270.
- `drift?: number` = `1.6` — Drift speed of the nearest layer, in cells per second. 0 holds them still. Default 1.6.
- `nebula?: number` = `0.5` — Strength of a faint dithered haze behind the stars, 0 to 1. Default 0.5.

## stat-card
`import { StatCard } from "@/components/dithercn/stat-card"`
Types: StatDirection, StatCardProps

**StatCardProps**
extends: Omit<ComponentProps<"div">, "children">
- `label: string` — What the number is, such as `"Monthly revenue"`.
- `value: number | string` — The headline number. Numbers get thousands separators; strings show as given.
- `delta?: number` — Change since the last period, in percent: `12.4` reads as +12.4%.
- `deltaLabel?: string` — What the change compares with, such as `"vs last month"`.
- `good?: StatDirection` = `"up"` — Which direction counts as good, for the delta colour. Default `"up"`.
- `trend?: readonly number[]` — Recent values, oldest first, drawn as a dithered area along the bottom.
- `fill?: FillVariant` = `"gradient"` — Texture under the trend line: `gradient` (bands that thin out below the line), `dotted`, `hatched` or `solid`. Default `gradient`.
- `bloom?: Bloom` = `"off"` — Soft glow in `color` behind the trend: `off`, `low` or `high`. Default `off`.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `"bayer4"`.
- `cell?: number` — Cell size in CSS pixels. Default `--dither-cell`.

## tunnel
`import { Tunnel } from "@/components/dithercn/tunnel"`
Types: TunnelCenter, TunnelProps

**TunnelProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" >
- `shape?: "circle" | "square"` = `"circle"` — The cross-section of the tunnel. Default `"circle"`.
- `rings?: number` = `1` — How close together the rings are. 1 is the default spacing; 2 packs twice as many in.
- `spokes?: number` = `12` — Lines running along the walls, 0 to 32. 0 leaves only the rings. Default 12.
- `center?: TunnelCenter` = `[0.5, 0.5]` — The vanishing point, as fractions of the box from the top left. Default `[0.5, 0.5]`.
- `sway?: number` = `1` — How far the vanishing point wanders, 0 holds it still. Default 1.
- `fog?: number` = `1` — Size of the empty fog in the middle. 2 doubles it to clear room for text. Default 1.

## uptime-bar
`import { UptimeBar } from "@/components/dithercn/uptime-bar"`
Types: UptimeStatus, UptimeDay, UptimeBarProps

**UptimeBarProps**
extends: Omit<ComponentProps<"div">, "children">
- `label: string` — The service, such as `"API"`.
- `days: readonly UptimeDay[]` — One entry per day, oldest first. The last 30, 60 or 90 show, depending on width.
- `colors?: Partial<Record<UptimeStatus, DitherColor>>` — Colours per status, as palette names or CSS colours. Default: green up, orange degraded, red down, grey for no data.
- `fill?: FillVariant` = `"gradient"` — Texture of the up days. Default `gradient`: dense at the base, thinning upward. Degraded days are always hatched, down days solid and days without data dotted, so status never relies on colour alone.
- `bloom?: Bloom` = `"off"` — Soft glow behind degraded and down days, so incidents stand out: `off`, `low` or `high`. Default `off`.
- `locale?: string` = `"en-US"` — Locale for dates in the tooltip. Default `"en-US"`.
- `matrix?: DitherMatrix` = `"bayer4"` — Gradient only: threshold matrix. Default `"bayer4"`.
- `cell?: number` = `2` — Cell size in CSS pixels. Default 2, so narrow bars still show a pattern.

## voronoi
`import { Voronoi } from "@/components/dithercn/voronoi"`
Types: VoronoiVariant, VoronoiProps

**VoronoiProps**
extends: Omit< DitherShaderProps, "field" | "colorField" | "uniforms" | "fallback" >
- `variant?: VoronoiVariant` = `"foam"` — `"foam"`: bright thin walls with Plateau borders where they meet, and dark cells lit softly from inside. `"glaze"`: flat cells at stepped dither levels split by open cracks, with a finer crackle across them. `"stone"`: raised tiles with rounded corners, bevelled and lit from the top left. Default `"foam"`.
- `scale?: number` = `1` — How many cells fit in the box. 1 puts about five across its shorter side; 2 doubles that. Default 1.
- `wall?: number` = `1.5` — Width of the walls between cells, in dither cells, the same along every wall. Capped at a fifth of a cell's size. Default 1.5.
- `drift?: number` = `1` — How fast the seeds wander, so cells swell, shrink and trade edges. 0 holds them still. Default 1.
- `fade?: number` = `0` — How far the cells fade out in the middle of the box, 0 to 1, to clear room for text. Default 0.
- `colors?: readonly [DitherColor, ...DitherColor[]]` — Give each cell its own colour, picked from this list. Walls in `"foam"` keep the last palette colour; the rest of the palette is unused.

## waves
`import { Waves } from "@/components/dithercn/waves"`
Types: WavesVariant, WavesProps

**WavesProps**
extends: Omit< DitherShaderProps, "field" | "uniforms" | "fallback" > & WavesVariant
- `variant?: "ocean"` — Rows of swells rolling towards the viewer below a glowing horizon.
- `horizon?: number` — Height of the horizon, 0 (bottom) to 1 (top). Default 0.62.
- `layers?: number` = `6` — How many waves, 2 to 8. Default 6.
- `amplitude?: number` = `1` — Height of the waves. 1 is calm; 2 is rough. Default 1.

## world-land
`import { LAND_COLUMNS, LAND_ROWS, landMask, isLand, landCoverage } from "@/components/dithercn/world-land"`
Types: LatLon

## shared: DitherShaderProps (@/lib/dither)
Props every shader component (Aurora, Plasma, etc.) inherits via 'extends Omit<DitherShaderProps, ...>'.
- `field: string` — GLSL that defines `float field(vec2 uv, vec2 res, float t)`, returning the tone in [0, 1] for one cell: 0 is paper, 1 is ink. `uv` is the cell centre in [0, 1] with y pointing up, `res` the size in cells, `t` the time in seconds (scaled by `speed`). May define helpers too.
- `colorField?: string` — GLSL that defines `colorField(vec2 uv, vec2 res, float t)`, returning the ink colour for one cell as `vec3` or `vec4` RGB(A) in [0, 1], with the same arguments as `field`. Set it when colour should vary on its own: a rainbow, a hue per shape. The field's tone still decides where the dots go, and each dot takes this colour; cells without a dot are paper (`palette[0]`). `spectrum(h)` and `paletteColor(x)` help.
- `uniforms?: DitherUniforms` = `NO_UNIFORMS` — Extra uniforms, declared for you by name: numbers become `float`, tuples `vec2` to `vec4`. Names must not start with `u_`.
- `matrix?: DitherMatrix` = `"bayer4"` — Threshold matrix. Default `"bayer4"`.
- `levels?: number` — Tones the field snaps to before dithering, 2 to 256. Default: every tone the matrix can draw.
- `cell?: number` — Cell size in CSS pixels. Default: `--dither-cell`, or 3.
- `palette?: DitherPalette` = `DEFAULT_PALETTE` — Colours from paper (tone 0) to ink (tone 1). Default `["--dither-paper", "--dither-ink"]`. With `colorField`, the first is the paper and the rest are what `paletteColor` reads.
- `speed?: number` = `1` — Time multiplier. Default 1.
- `animate?: boolean` = `true` — `false` stops the motion. A shader that never moved draws `stillTime`; one that was moving holds its current frame. Default `true`.
- `fps?: number` = `30` — Frame rate cap. Default 30.
- `stillTime?: number` = `0` — The moment shown when motion is off or reduced, in field seconds. Default 0.
- `fallback?: ReactNode` — Painted until the first WebGL frame, while the shader is far offscreen, and whenever WebGL is unavailable. Default: flat paper.

## engine: @/lib/dither
Value exports of `@/lib/dither` (see engine-api.md in the skill for usage): BAYER_2, BAYER_4, BAYER_8, BLUE_NOISE_64, DITHER_MATRICES, getThresholdMap, isInked, thresholdAt, cssColor, DEFAULT_PALETTE, DITHER_COLOR_NAMES, DITHER_COLORS, MOTION, BLOOM_LEVELS, BLOOMS, bloomFilter, bloomLayerStyle, bloomStyle, ditherRamp, FILL_VARIANTS, fillStyle, fillTile, SERIES_COLORS, seriesColor, readDitherCell, resolveColor, subscribeToTheme, useDitherColors, useDocumentVisible, useFrameLoop, useInView, usePrefersReducedMotion, DitherShader, MAX_LIVE_CONTEXTS, BloomBox, BloomGroup, FillPattern, DitherPattern, ditherMask, ditherMaskStyle, ditherPath, DITHER_METHODS, ditherImage

`import { cn } from "@/lib/utils"`
