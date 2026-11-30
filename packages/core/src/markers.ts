// Marker blocks: find, replace and append the text between a start and an end marker.
// Used for the auto section of PROJECT.md and the rules block of AGENTS.md. Pure: no file access.

/** Markers that delimit the auto-generated sections of PROJECT.md. */
export const AUTO_START = "<!-- seance:auto:start -->";
export const AUTO_END = "<!-- seance:auto:end -->";

/** Markers that delimit the rules block `seance init` writes into AGENTS.md. */
export const RULES_START = "<!-- seance:rules:start -->";
export const RULES_END = "<!-- seance:rules:end -->";

/**
 * What a text holds for one marker pair.
 * `ok` means exactly one start and one end, start first. `body` is everything between the two markers
 * (including the line break after the start marker); `bodyStart` and `bodyEnd` are its string offsets.
 */
export type BlockState =
  | { state: "missing" }
  | { state: "malformed" }
  | { state: "ok"; bodyStart: number; bodyEnd: number; body: string };

/** Counts non-overlapping occurrences of `needle` in `text`. */
function countOccurrences(text: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}

/** Looks for one marker pair: no marker at all is `missing`, exactly one start then one end is `ok`, anything else is `malformed`. */
export function findBlock(text: string, start: string, end: string): BlockState {
  const starts = countOccurrences(text, start);
  const ends = countOccurrences(text, end);
  if (starts === 0 && ends === 0) return { state: "missing" };
  if (starts !== 1 || ends !== 1) return { state: "malformed" };
  const startAt = text.indexOf(start);
  const endAt = text.indexOf(end);
  if (startAt + start.length > endAt) return { state: "malformed" };
  const bodyStart = startAt + start.length;
  return { state: "ok", bodyStart, bodyEnd: endAt, body: text.slice(bodyStart, endAt) };
}

/**
 * Replaces the text between the markers with `body`, exactly as given (the caller adds the line breaks
 * and picks the line ending). Throws RangeError unless the markers are well formed.
 */
export function replaceBlockBody(text: string, start: string, end: string, body: string): string {
  const block = findBlock(text, start, end);
  if (block.state !== "ok") throw new RangeError(`cannot replace: markers are ${block.state}`);
  return text.slice(0, block.bodyStart) + body + text.slice(block.bodyEnd);
}

/**
 * Appends a marker block at the end of a text that has no markers. The original text stays an exact prefix.
 * The block uses the text's own line ending (CRLF when the text has any CRLF). Throws RangeError unless the markers are missing.
 */
export function appendBlock(text: string, start: string, end: string, body: string): string {
  const block = findBlock(text, start, end);
  if (block.state !== "missing") throw new RangeError(`cannot append: markers are ${block.state}`);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lead = text === "" || text.endsWith(eol) ? "" : eol;
  const bodyWithEol = body.replaceAll("\r\n", "\n").replaceAll("\n", eol);
  return text + lead + eol + start + eol + bodyWithEol + end + eol;
}

/** Returns true when the text contains a well-formed auto section (start before end). */
export function hasAutoSection(text: string): boolean {
  const start = text.indexOf(AUTO_START);
  if (start === -1) return false;
  return text.indexOf(AUTO_END, start + AUTO_START.length) !== -1;
}
/** Result of `mergeAutoSections`: the new text (and whether it differs from the old one), or why the markers cannot be used. */
export type AutoMerge = { status: "ok"; text: string; changed: boolean } | { status: "missing" } | { status: "malformed" };
/**
 * Replaces the text between the auto markers of PROJECT.md with `body` and keeps every character outside them (a BOM too).
 * The body gets the line ending the text already uses (CRLF when the text has any CRLF) and starts and ends on its own line.
 * Throws RangeError when the body itself contains an auto marker.
 */
export function mergeAutoSections(text: string, body: string): AutoMerge {
  if (body.includes(AUTO_START) || body.includes(AUTO_END)) throw new RangeError("body must not contain an auto marker");
  const block = findBlock(text, AUTO_START, AUTO_END);
  if (block.state !== "ok") return { status: block.state };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let normal = body.replace(/\r\n?/g, "\n");
  if (!normal.endsWith("\n")) normal += "\n";
  const next = text.slice(0, block.bodyStart) + eol + normal.replaceAll("\n", eol) + text.slice(block.bodyEnd);
  return { status: "ok", text: next, changed: next !== text };
}
