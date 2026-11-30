// Tests for the git output parsers: example E3 and property P7 (generated entries round-trip, junk never throws).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseNulPaths, parseNumstatZ, type NumstatEntry } from "./git-parse.js";
describe("parseNumstatZ (E3)", () => {
  it("reads text and binary records and skips a bad one", () => {
    expect(parseNumstatZ("3\t1\tsrc/a.ts\0-\t-\timg.png\0x\ty\0")).toEqual([
      { path: "src/a.ts", added: 3, deleted: 1, binary: false },
      { path: "img.png", added: 0, deleted: 0, binary: true },
    ]);
  });
  it("skips a record that mixes - and a number, and keeps tabs inside a path", () => {
    expect(parseNumstatZ("-\t2\ta.ts\0")).toEqual([]);
    expect(parseNumstatZ("1\t0\ta\tb.ts\0")).toEqual([{ path: "a\tb.ts", added: 1, deleted: 0, binary: false }]);
  });
  it("returns an empty list for an empty output", () => {
    expect(parseNumstatZ("")).toEqual([]);
  });
});
describe("parseNulPaths", () => {
  it("splits on NUL and drops empty strings", () => {
    expect(parseNulPaths("a.ts\0b/c.ts\0")).toEqual(["a.ts", "b/c.ts"]);
    expect(parseNulPaths("")).toEqual([]);
  });
});
describe("P7: numstat round trip", () => {
  it("never throws on any string", () => {
    fc.assert(fc.property(fc.string({ unit: "binary" }), (text) => Array.isArray(parseNumstatZ(text))), { numRuns: 100 });
  });
  it("returns generated entries unchanged", () => {
    const entry = fc.record({
      path: fc.string({ minLength: 1 }).filter((p) => !p.includes("\0")),
      added: fc.nat(100_000),
      deleted: fc.nat(100_000),
      binary: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(entry, { maxLength: 10 }), (entries) => {
        const expected: NumstatEntry[] = entries.map((e) => (e.binary ? { ...e, added: 0, deleted: 0 } : e));
        const text = entries.map((e) => (e.binary ? `-\t-\t${e.path}\0` : `${e.added}\t${e.deleted}\t${e.path}\0`)).join("");
        expect(parseNumstatZ(text)).toEqual(expected);
      }),
      { numRuns: 100 },
    );
  });
});
