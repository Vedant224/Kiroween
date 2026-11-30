// Makes text safe to print in a terminal: removes escape sequences and control characters (Task 7, req 4.2).
// Pure. Text from a model, the state file, a path or the map is passed through here before it is printed.
export interface PlainTextOptions {
  /** Keep line breaks (as `\n`). Default: every line break becomes a space. */
  keepNewlines?: boolean;
  /** Cut the text to this many code points; the last 3 become `...`. */
  maxChars?: number;
}
// OSC, DCS, SOS, PM and APC strings run to a BEL, an ESC `\` or the end of the text.
const STRING_SEQUENCE = /\x1b[\]PX^_][\s\S]*?(\x07|\x1b\\|$)/g;
// CSI: `ESC [` or the one-byte C1 form, parameters, intermediates, one final byte.
const CSI_SEQUENCE = /(\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g;
// Any other ESC sequence of two or more bytes.
const OTHER_ESCAPE = /\x1b[\x20-\x2f]*[\x30-\x7e]/g;
// C0 controls except LF (\x0a stays; it was turned into a space before when line breaks are not kept), DEL and the C1 controls.
const CONTROLS = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/g;
// Bidi controls and the direction marks LRM (U+200E), RLM (U+200F) and ALM (U+061C), plus the line and paragraph separators.
const BIDI_AND_SEPARATORS = /[\u202a-\u202e\u2066-\u2069\u2028\u2029\u200e\u200f\u061c]/g;
/** Plain text for the terminal. Never throws. */
export function toPlainText(text: string, options: PlainTextOptions = {}): string {
  const keepNewlines = options.keepNewlines === true;
  let result = String(text)
    .replace(STRING_SEQUENCE, "")
    .replace(CSI_SEQUENCE, "")
    .replace(OTHER_ESCAPE, "")
    .replace(/\r\n|\r/g, "\n")
    .replace(/\t/g, " ");
  if (!keepNewlines) result = result.replace(/\n/g, " ");
  result = result.replace(CONTROLS, "").replace(BIDI_AND_SEPARATORS, "");
  const max = options.maxChars;
  if (max !== undefined && Number.isFinite(max)) {
    const points = Array.from(result);
    if (points.length > max) {
      const limit = Math.max(0, Math.floor(max));
      result = limit <= 3 ? points.slice(0, limit).join("") : `${points.slice(0, limit - 3).join("")}...`;
    }
  }
  return result;
}
