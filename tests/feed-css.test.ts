import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../app/feed.css', import.meta.url), 'utf8');

describe('feed.css', () => {
  it('lets the hidden attribute beat display rules (the DRY RUN badge is a .tag, which is inline-block)', () => {
    expect(css).toMatch(/\[hidden\]\{display:none!important\}/);
  });

  it('keeps the app shell full screen without vh units', () => {
    expect(css).toMatch(/\.app\{position:fixed;inset:0;/);
    expect(css).not.toMatch(/\b100vh\b/);
  });
});
