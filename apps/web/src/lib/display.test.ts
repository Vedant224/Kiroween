// Tests for the display helpers: examples X8 and X9, property W9.
import fc from "fast-check";
import { buildStructureMap } from "@seance/core";
import { describe, expect, it } from "vitest";
import { displayText, gradedByLine, localDate, mapCounts, mapSummaryLine, percent, plural, servedByLine } from "./display.js";

describe("displayText", () => {
  it("X8: removes bidi and escape sequences", () => {
    expect(displayText("a\u202Eb\x1b[31mc")).toBe("abc");
  });

  it("X8: keeps line breaks as LF", () => {
    expect(displayText("line1\r\nline2")).toBe("line1\nline2");
  });

  it("cuts to maxChars with three dots", () => {
    expect(displayText("abcdefghij", 6)).toBe("abc...");
  });

  it("W9: leaves no control or bidi character and is idempotent", () => {
    const bad = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c\u2028\u2029]/;
    const arbText = fc.oneof(
      fc.string({ maxLength: 80 }),
      fc.string({ unit: "binary", maxLength: 80 }),
      fc.array(fc.constantFrom("a", "\x1b", "[", "31m", "\u202e", "\r", "\n", "\x07", "]", "\x9b", "\u2028", "\t"), { maxLength: 30 }).map((parts) => parts.join("")),
    );
    fc.assert(
      fc.property(arbText, (text) => {
        const once = displayText(text);
        expect(bad.test(once)).toBe(false);
        expect(displayText(once)).toBe(once);
      }),
    );
  });
});

describe("dates and counts", () => {
  it("X9: localDate uses local time", () => {
    expect(localDate(new Date(2026, 11, 3, 23, 30))).toBe("2026-12-03");
    expect(localDate(new Date(2026, 0, 9, 0, 5))).toBe("2026-01-09");
  });

  it("rounds a score to a percent", () => {
    expect(percent(0.666)).toBe(67);
    expect(percent(0)).toBe(0);
    expect(percent(1)).toBe(100);
    expect(percent(1.4)).toBe(100);
  });

  it("X9: plural", () => {
    expect(plural(1, "file", "files")).toBe("1 file");
    expect(plural(0, "file", "files")).toBe("0 files");
    expect(plural(2, "class", "classes")).toBe("2 classes");
  });

  it("counts what the map holds and words the summary line", () => {
    const map = buildStructureMap([
      { path: "src/a.ts", content: 'import { x } from "./b";\nexport function f() {}\nexport class C { m() {} }\n' },
      { path: "src/b.ts", content: "export const x = 1;\n" },
    ]);
    expect(mapCounts(map)).toEqual({ files: 2, functions: 1, classes: 1, imports: 1, exports: 3 });
    expect(mapSummaryLine(map)).toBe("The spirits see 2 files, 1 function, 1 class, 1 import and 3 exports.");
  });
});

describe("who made it", () => {
  it("X9: servedByLine", () => {
    expect(servedByLine({ servedBy: "gemini", model: "gemini-2.5-flash-lite", local: false })).toBe("Questions by Gemini (gemini-2.5-flash-lite)");
    expect(servedByLine({ servedBy: "nvidia", local: false })).toBe("Questions by NVIDIA");
    expect(servedByLine({ servedBy: "openrouter", model: "m", local: false })).toBe("Questions by OpenRouter (m)");
    expect(servedByLine({ servedBy: "structural", local: true })).toBe("Questions from the code structure (Seance API unreachable)");
    expect(servedByLine({ servedBy: "structural", local: false })).toBe("Questions from the code structure (AI unavailable)");
  });

  it("X9: gradedByLine", () => {
    expect(gradedByLine({ servedBy: "keyword", local: true }, true)).toBe("rough keyword grade");
    expect(gradedByLine({ servedBy: "gemini", model: "g", local: false }, false)).toBe("graded by Gemini (g)");
    expect(gradedByLine({ servedBy: "keyword", local: false }, false)).toBe("graded by keywords");
  });
});
