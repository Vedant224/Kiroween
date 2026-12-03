// CSS checks for the Halloween theme: all motion sits inside a prefers-reduced-motion: no-preference block,
// and the decoration layers ignore the pointer.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.css"), "utf8");
const MEDIA = "@media (prefers-reduced-motion: no-preference)";

/** The text inside every `{ ... }` block that follows the media query, and the css with those blocks removed. */
function splitMotion(source: string): { inside: string; outside: string } {
  let inside = "";
  let outside = "";
  let cursor = 0;
  for (let start = source.indexOf(MEDIA); start !== -1; start = source.indexOf(MEDIA, cursor)) {
    outside += source.slice(cursor, start);
    let depth = 0;
    let end = source.indexOf("{", start);
    const bodyStart = end + 1;
    for (; end < source.length; end++) {
      if (source[end] === "{") depth++;
      if (source[end] === "}") depth--;
      if (depth === 0) break;
    }
    inside += source.slice(bodyStart, end);
    cursor = end + 1;
  }
  outside += source.slice(cursor);
  return { inside, outside };
}

describe("Halloween CSS", () => {
  const { inside, outside } = splitMotion(css);

  it("has a prefers-reduced-motion: no-preference block that holds the animations", () => {
    expect(css).toContain(MEDIA);
    expect(inside).toContain("@keyframes");
    expect(inside).toMatch(/animation:/);
  });

  it("has no animation or keyframes outside that block", () => {
    expect(outside).not.toMatch(/animation/);
    expect(outside).not.toContain("@keyframes");
  });

  it("hides the bats until motion is allowed", () => {
    expect(outside).toMatch(/\.bat\s*\{[^}]*display:\s*none/);
    expect(inside).toMatch(/\.bat\s*\{[^}]*display:\s*block/);
  });

  it("makes the sky layer and decorations ignore the pointer", () => {
    expect(outside).toMatch(/\.night-sky\s*\{[^}]*pointer-events:\s*none/);
    expect(outside).toMatch(/\.decoration\s*\{[^}]*pointer-events:\s*none/);
  });

  it("loads nothing from outside (the CSP allows only same-origin styles, fonts and images)", () => {
    expect(css).not.toMatch(/url\(/);
    expect(css).not.toMatch(/@import\s+url|https?:\/\//);
  });
});
