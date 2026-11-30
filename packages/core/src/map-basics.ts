// Map basics: the limits, the path normaliser and two constants that Babel-free modules need.
// Kept apart from structure-map.ts so the web bundle never pulls in the Babel parser.
export const MAP_LIMITS = { maxFiles: 50, maxTotalBytes: 102_400 } as const;
/** Most names kept in `mentionedNames`. A list of exactly this length may have been cut. */
export const MAX_MENTIONED_NAMES = 500;

/** `superClass` text for an `extends` expression that is not a name or a dotted name, for example `mixin(Base)`. */
export const UNKNOWN_SUPERCLASS = "(expression)";
/**
 * Replaces `\` with `/`, collapses repeated slashes, drops every `.` segment (`./a`, `a/./b`),
 * a leading `/` and a trailing `/`. `..` segments are kept.
 */
export function normalisePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
}
