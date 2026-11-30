// Tests for the theme: example X12 (contrast ratios).
import { describe, expect, it } from "vitest";
import { THEME, contrastRatio } from "./theme.js";

describe("contrastRatio", () => {
  it("is 21 for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 2);
  });

  it("is 1 for the same color", () => {
    expect(contrastRatio("#336699", "#336699")).toBeCloseTo(1, 5);
  });
});

describe("THEME contrast (X12)", () => {
  const pairs: [string, `#${string}`, `#${string}`][] = [
    ["foreground on background", THEME.foreground, THEME.background],
    ["muted on background", THEME.muted, THEME.background],
    ["accent on background", THEME.accent, THEME.background],
    ["accentForeground on accent", THEME.accentForeground, THEME.accent],
    ["danger on surface", THEME.danger, THEME.surface],
    ["success on surface", THEME.success, THEME.surface],
    ["foreground on surface", THEME.foreground, THEME.surface],
    ["muted on surface", THEME.muted, THEME.surface],
  ];
  for (const [name, a, b] of pairs) {
    it(`${name} is at least 4.5:1`, () => {
      expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
