// Tests for toPlainText: exact examples (E1) and property P1.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { toPlainText } from "./terminal-text.js";

describe("toPlainText examples (E1)", () => {
  it("removes CSI, OSC and hyperlink sequences", () => {
    expect(toPlainText("a\x1b[31mred\x1b[0m b")).toBe("ared b");
    expect(toPlainText("x\x1b]0;title\x07y")).toBe("xy");
    expect(toPlainText("\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\")).toBe("link");
    expect(toPlainText("\x9b2J!")).toBe("!");
    expect(toPlainText("a\x1b]0;rest")).toBe("a");
  });
  it("removes bidi controls and other control characters", () => {
    expect(toPlainText("\u202eevil\u2066")).toBe("evil");
    expect(toPlainText("bell\x07")).toBe("bell");
    expect(toPlainText("a\u2028b\u2029c")).toBe("abc");
    // changed after review: direction marks are removed too
    expect(toPlainText("a\u200eb\u200fc\u061cd")).toBe("abcd");
  });
  it("turns tab, CR and LF into spaces, or keeps LF", () => {
    expect(toPlainText("tab\there")).toBe("tab here");
    expect(toPlainText("l1\r\nl2\rl3")).toBe("l1 l2 l3");
    expect(toPlainText("l1\r\nl2\rl3", { keepNewlines: true })).toBe("l1\nl2\nl3");
  });
  it("cuts to maxChars code points", () => {
    expect(toPlainText("abcdef", { maxChars: 5 })).toBe("ab...");
    expect(toPlainText("abcde", { maxChars: 5 })).toBe("abcde");
    expect(toPlainText("abcdef", { maxChars: 2 })).toBe("ab");
    expect(toPlainText("😀😀😀😀😀😀", { maxChars: 5 })).toBe("😀😀...");
  });
});

const BAD = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u2028\u2029\u200e\u200f\u061c]/;
const BAD_KEEP_LF = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u2028\u2029\u200e\u200f\u061c]/;
const pieces = fc.oneof(
  fc.string(),
  fc.string({ unit: "binary" }),
  fc.constantFrom("\x1b[31m", "\x1b]0;t\x07", "\x1b]8;;u\x1b\\", "\x1bP1$r\x1b\\", "\x1b", "\x9b", "\r\n", "\r", "\n", "\t", "\u202e", "\u200e", "\u200f", "\u061c", "\x07", "\x1b(B"),
);
const arbText = fc.array(pieces, { maxLength: 8 }).map((parts) => parts.join(""));

describe("P1 toPlainText properties", () => {
  it("never throws and leaves no control characters", () => {
    fc.assert(
      fc.property(arbText, (text) => {
        expect(BAD.test(toPlainText(text))).toBe(false);
        expect(BAD_KEEP_LF.test(toPlainText(text, { keepNewlines: true }))).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
  it("is idempotent", () => {
    fc.assert(
      fc.property(arbText, fc.boolean(), (text, keepNewlines) => {
        const once = toPlainText(text, { keepNewlines });
        expect(toPlainText(once, { keepNewlines })).toBe(once);
      }),
      { numRuns: 100 },
    );
  });
  it("returns printable ASCII without ESC unchanged", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[\x20-\x7e]*$/), (text) => {
        expect(toPlainText(text)).toBe(text);
      }),
      { numRuns: 100 },
    );
  });
  it("respects maxChars", () => {
    fc.assert(
      fc.property(arbText, fc.integer({ min: 0, max: 30 }), (text, maxChars) => {
        const result = toPlainText(text, { maxChars });
        expect(Array.from(result).length).toBeLessThanOrEqual(maxChars);
        expect(toPlainText(result, { maxChars })).toBe(result);
      }),
      { numRuns: 100 },
    );
  });
});
