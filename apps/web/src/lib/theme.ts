// The color theme as data, plus the WCAG 2 contrast formula, so a test can check the colors and index.css can be compared to them.
type Hex = `#${string}`;

export const THEME: Record<"background" | "surface" | "foreground" | "muted" | "accent" | "accentForeground" | "danger" | "success" | "border", Hex> = {
  background: "#0b0a10",
  surface: "#16141f",
  foreground: "#ece8f4",
  muted: "#a49cb5",
  accent: "#ff8a3d",
  accentForeground: "#0b0a10",
  danger: "#ff7a7a",
  success: "#7ee0a1",
  border: "#2a2638",
};

/** Relative luminance of a #rrggbb color (WCAG 2). */
function luminance(hex: Hex): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/** Contrast ratio of two colors, 1 to 21. */
export function contrastRatio(a: Hex, b: Hex): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}
