// Tests for formatMapSummary: the exact example E2, an unparsed file, the 10-file cap and property P9 (summary part).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatMapSummary, MAX_SUMMARY_FILES } from "./map-summary.js";
import { buildStructureMap } from "./structure-map.js";
import { toPlainText } from "./terminal-text.js";

describe("formatMapSummary", () => {
  // Changed Dec 2 after manual test: "1 classes" in the summary header.
  it("uses the singular for a count of 1 and the plural otherwise", () => {
    const one = buildStructureMap([{ path: "a.ts", content: "export class A {}\nfunction f() {}" }]);
    expect(formatMapSummary(one)[0]).toBe("Structure map: 1 file (1 parsed), 1 export, 1 function, 1 class");
    const two = buildStructureMap([
      { path: "a.ts", content: "export class A {}\nexport class B {}\nexport function f() {}\nexport function g() {}" },
      { path: "b.ts", content: "export const x = 1;" },
    ]);
    expect(formatMapSummary(two)[0]).toBe("Structure map: 2 files (2 parsed), 5 exports, 2 functions, 2 classes");
    const none = buildStructureMap([{ path: "a.ts", content: "const x = 1;" }]);
    expect(formatMapSummary(none)[0]).toBe("Structure map: 1 file (1 parsed), 0 exports, 0 functions, 0 classes");
  });
  it("E2: summarises two parsed files", () => {
    const map = buildStructureMap([
      { path: "src/math.ts", content: "export function add(a, b) { return a + b }\nexport function sub(a, b) { return a - b }" },
      { path: "src/app.ts", content: 'import { add } from "./math.js";\nexport function main() { return add(1, 2) }' },
    ]);
    expect(formatMapSummary(map)).toEqual([
      "Structure map: 2 files (2 parsed), 3 exports, 3 functions, 0 classes",
      "  src/app.ts: exports main; imports ./math.js",
      "  src/math.ts: exports add, sub",
    ]);
  });

  it("says when a file has no exports and counts class methods", () => {
    const map = buildStructureMap([{ path: "a.ts", content: "class A { m() {} n() {} }" }]);
    expect(formatMapSummary(map)).toEqual(["Structure map: 1 file (1 parsed), 0 exports, 2 functions, 1 class", "  a.ts: no exports"]);
  });

  it("shows an unparsed file with its language", () => {
    const map = buildStructureMap([{ path: "broken.ts", content: "export function ( {" }]);
    const lines = formatMapSummary(map);
    expect(lines[0]).toContain("(0 parsed)");
    expect(lines[1]).toBe("  broken.ts: not parsed (typescript)");
  });

  it("cuts long name lists with +k more", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const map = buildStructureMap([{ path: "x.ts", content: names.map((n) => `export const ${n} = 1;`).join("\n") }]);
    expect(formatMapSummary(map)[1]).toBe("  x.ts: exports a, b, c, d, e, f +2 more");
  });

  it("shows 10 file lines and an `and 2 more files` line for 12 files", () => {
    const sources = Array.from({ length: 12 }, (_unused, i) => ({ path: `f${String(i).padStart(2, "0")}.ts`, content: "export const x = 1;" }));
    const lines = formatMapSummary(buildStructureMap(sources));
    expect(lines).toHaveLength(1 + MAX_SUMMARY_FILES + 1);
    expect(lines.at(-1)).toBe("  and 2 more files");
  });
});

const arbName = fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,8}$/);
const arbSource = fc.record({
  name: arbName,
  names: fc.array(arbName, { maxLength: 8 }),
  broken: fc.boolean(),
});

describe("P9 formatMapSummary properties", () => {
  it("has at most 12 lines, is deterministic and is already plain text", () => {
    fc.assert(
      fc.property(fc.array(arbSource, { maxLength: 15 }), (items) => {
        const seen = new Set<string>();
        const sources = items
          .filter((item) => !seen.has(item.name) && seen.add(item.name))
          .map((item) => ({
            path: `src/${item.name}.ts`,
            content: item.broken ? "export function ( {" : item.names.map((n) => `export const ${n} = 1;`).join("\n"),
          }));
        const map = buildStructureMap(sources);
        const lines = formatMapSummary(map);
        expect(lines.length).toBeLessThanOrEqual(12);
        expect(formatMapSummary(map)).toEqual(lines);
        for (const line of lines) expect(toPlainText(line)).toBe(line);
      }),
      { numRuns: 100 },
    );
  });
});
