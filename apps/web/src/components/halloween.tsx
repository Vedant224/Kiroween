// Halloween decorations (added Dec 2: Halloween theme): inline SVG and empty divs, styled in index.css.
// Every piece is aria-hidden and ignores the pointer. No images, fonts or inline styles (the CSP forbids them).
import { cn } from "../lib/utils.js";

interface DecorationProps {
  className?: string;
}

/** A small ghost. `happy` has a smile, `spooky` has an open mouth and wide eyes. */
export function Ghost({ className, mood = "happy" }: DecorationProps & { mood?: "happy" | "spooky" }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 32 34" className={cn("decoration", className)}>
      <path
        d="M16 2C9.4 2 5 7 5 13.5V31l3.67-3 3.67 3 3.66-3 3.67 3 3.67-3L27 31V13.5C27 7 22.6 2 16 2z"
        fill="#ece8f4"
      />
      {mood === "happy" ? (
        <>
          <ellipse cx="12" cy="14" rx="1.8" ry="2.6" fill="#0b0a10" />
          <ellipse cx="20" cy="14" rx="1.8" ry="2.6" fill="#0b0a10" />
          <path d="M12.5 19.5q3.5 3.2 7 0" fill="none" stroke="#0b0a10" strokeWidth="1.4" strokeLinecap="round" />
        </>
      ) : (
        <>
          <ellipse cx="11.5" cy="13.5" rx="2.4" ry="3.2" fill="#0b0a10" />
          <ellipse cx="20.5" cy="13.5" rx="2.4" ry="3.2" fill="#0b0a10" />
          <ellipse cx="16" cy="21.5" rx="2.6" ry="3.6" fill="#0b0a10" />
        </>
      )}
    </svg>
  );
}

/** A jack-o'-lantern with a lit face. */
export function Pumpkin({ className }: DecorationProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 40 38" className={cn("decoration", className)}>
      <path d="M18.5 10c0-3.2 1-5.2 3.2-6.4l1.6 1.6c-1.2.8-1.8 2-1.8 4.8z" fill="#5c8a3c" />
      <ellipse cx="11.5" cy="23" rx="9" ry="12" fill="#d9600f" />
      <ellipse cx="28.5" cy="23" rx="9" ry="12" fill="#d9600f" />
      <ellipse cx="20" cy="23" rx="10" ry="13" fill="#ff8a3d" />
      <path d="M13 17.5l3.6 5.5H9.4zM27 17.5l3.6 5.5h-7.2z" fill="#2a1206" />
      <path d="M11.5 27.5l3 3 2.8-2.4 2.7 3 2.7-3 2.8 2.4 3-3-1.6 5q-7.2 3.6-14.4 0z" fill="#2a1206" />
    </svg>
  );
}

/** A bat silhouette. The two wings are separate shapes so CSS can flap them. */
function Bat({ className }: DecorationProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 44 20" className={cn("bat", className)}>
      <path
        className="bat-wing bat-wing-left"
        d="M20 9C16 4 9 2.5 1 4c3 1.2 4.2 3.2 4.6 5.6 1.4-1 3.2-.9 4.6.4 1-1.3 2.8-1.7 4.2-.8 1.4-.9 3.4-.6 4.6.6z"
        fill="currentColor"
      />
      <path
        className="bat-wing bat-wing-right"
        d="M24 9C28 4 35 2.5 43 4c-3 1.2-4.2 3.2-4.6 5.6-1.4-1-3.2-.9-4.6.4-1-1.3-2.8-1.7-4.2-.8-1.4-.9-3.4-.6-4.6.6z"
        fill="currentColor"
      />
      <path d="M19.500 6.500L20.500 3.500 22 6l1.500-2.500 1 3c.7 1 1 2.200 1 3.500 0 2.200-1.600 4-3.500 4s-3.500-1.800-3.500-4c0-1.300.3-2.500 1-3.500z" fill="currentColor" />
    </svg>
  );
}

// Cobweb geometry: a quarter web anchored at the top-left corner of its box, made of spokes plus sagging rings.
const SPOKE_COUNT = 5;
const RING_RADII = [24, 44, 64, 84];
const SPOKE_POINTS = Array.from({ length: SPOKE_COUNT }, (_, i) => {
  const angle = (i / (SPOKE_COUNT - 1)) * (Math.PI / 2);
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
});
const point = (radius: number, cos: number, sin: number) => `${(radius * cos).toFixed(1)} ${(radius * sin).toFixed(1)}`;
const SPOKES = SPOKE_POINTS.map((p) => `M0 0L${point(100, p.cos, p.sin)}`).join("");
const RINGS = RING_RADII.map((radius) =>
  SPOKE_POINTS.slice(0, -1)
    .map((from, i) => {
      const to = SPOKE_POINTS[i + 1]!;
      // The control point sits between the two spokes, a little closer to the corner, so the thread sags.
      const midAngle = ((i + 0.5) / (SPOKE_COUNT - 1)) * (Math.PI / 2);
      const sag = radius * 0.82;
      return `M${point(radius, from.cos, from.sin)}Q${point(sag, Math.cos(midAngle), Math.sin(midAngle))} ${point(radius, to.cos, to.sin)}`;
    })
    .join(""),
).join("");

/** A cobweb; CSS flips it into the other corners. */
export function Cobweb({ className }: DecorationProps) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 100 100" className={cn("cobweb", className)}>
      <g fill="none" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round">
        <path d={SPOKES} />
        <path d={RINGS} />
      </g>
    </svg>
  );
}

/**
 * The night behind the whole app: stars, moon glow, drifting fog, three bats and two cobwebs.
 * It sits at z-index -1, so it is always behind the page content.
 */
export function NightSky() {
  return (
    <div aria-hidden="true" className="night-sky">
      <div className="night-stars" />
      <div className="night-moon" />
      <div className="night-fog night-fog-back" />
      <div className="night-fog night-fog-front" />
      <Bat className="bat-1" />
      <Bat className="bat-2" />
      <Bat className="bat-3" />
      <Cobweb className="cobweb-left" />
      <Cobweb className="cobweb-right" />
    </div>
  );
}
