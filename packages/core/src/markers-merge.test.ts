// Tests for `mergeAutoSections`: examples E1 and E2, and properties P1 (outside text untouched), P2 (idempotent), P3 (marker states).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AUTO_END, AUTO_START, findBlock, mergeAutoSections } from "./markers.js";
describe("mergeAutoSections (E1)", () => {
  it("replaces only the text between the markers", () => {
    const text = `# P\n\nintro\n${AUTO_START}\nold\n${AUTO_END}\ntail\n`;
    expect(mergeAutoSections(text, "## Latest change\nX")).toEqual({
      status: "ok",
      changed: true,
      text: `# P\n\nintro\n${AUTO_START}\n## Latest change\nX\n${AUTO_END}\ntail\n`,
    });
  });
});
describe("mergeAutoSections (E2)", () => {
  it("writes CRLF when the text uses CRLF", () => {
    const text = `# P\n\nintro\n${AUTO_START}\nold\n${AUTO_END}\ntail\n`.replaceAll("\n", "\r\n");
    const result = mergeAutoSections(text, "## Latest change\nX");
    expect(result).toEqual({
      status: "ok",
      changed: true,
      text: `# P\r\n\r\nintro\r\n${AUTO_START}\r\n## Latest change\r\nX\r\n${AUTO_END}\r\ntail\r\n`,
    });
  });
  it("reports missing and malformed markers", () => {
    expect(mergeAutoSections("a", "x")).toEqual({ status: "missing" });
    expect(mergeAutoSections(`${AUTO_START}\n${AUTO_START}\n${AUTO_END}`, "x")).toEqual({ status: "malformed" });
    expect(mergeAutoSections(`${AUTO_END}\n${AUTO_START}`, "x")).toEqual({ status: "malformed" });
  });
  it("throws RangeError when the body holds a marker", () => {
    const text = `${AUTO_START}\n${AUTO_END}`;
    expect(() => mergeAutoSections(text, `a ${AUTO_END} b`)).toThrow(RangeError);
    expect(() => mergeAutoSections(text, AUTO_START)).toThrow(RangeError);
  });
  it("reports unchanged when the section already has the body", () => {
    const text = `${AUTO_START}\nX\n${AUTO_END}\n`;
    expect(mergeAutoSections(text, "X\n")).toEqual({ status: "ok", changed: false, text });
  });
});
const token = fc.oneof(
  fc.constantFrom("a", " ", "\n", "\r\n", "\r", "\uFEFF", "<!--", "-->", "#", "|", "`"),
  fc.string({ maxLength: 6 }),
);
const arbText = fc
  .array(token, { maxLength: 8 })
  .map((parts) => parts.join(""))
  .filter((text) => !text.includes(AUTO_START) && !text.includes(AUTO_END));
describe("P1 and P2", () => {
  it("keeps the text outside the markers exactly, and merging twice changes nothing", () => {
    fc.assert(
      fc.property(arbText, arbText, arbText, arbText, (before, old, after, body) => {
        const text = before + AUTO_START + old + AUTO_END + after;
        const first = mergeAutoSections(text, body);
        expect(first.status).toBe("ok");
        if (first.status !== "ok") return;
        expect(first.text.startsWith(before + AUTO_START)).toBe(true);
        expect(first.text.endsWith(AUTO_END + after)).toBe(true);
        const second = mergeAutoSections(first.text, body);
        expect(second).toEqual({ status: "ok", text: first.text, changed: false });
      }),
      { numRuns: 100 },
    );
  });
});
describe("P3: marker states", () => {
  it("never throws for a body without markers and agrees with findBlock", () => {
    const piece = fc.oneof(fc.constantFrom(AUTO_START, AUTO_END, "x", "\n"), fc.string({ maxLength: 5 }));
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 8 }).map((p) => p.join("")), arbText, (text, body) => {
        const result = mergeAutoSections(text, body);
        const block = findBlock(text, AUTO_START, AUTO_END);
        expect(result.status).toBe(block.state);
      }),
      { numRuns: 100 },
    );
  });
});
