// Tests for question targets: example X7 and property W8.
import fc from "fast-check";
import { buildStructureMap, normalisePath } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
import { entryAnchorId, questionTarget } from "./question-target.js";
import { arbItems, arbMap } from "./test-support/arb.js";

const MAP = buildStructureMap([
  {
    path: "src/math.ts",
    content: "export function add(a: number, b: number) {\n  return a + b;\n}\n\n\nexport function mul(a: number, b: number) {\n  return a * b;\n}\n",
  },
  { path: "src/box.ts", content: "export class Box {\n  open() {}\n  close() {}\n}\n" },
]);

function item(source: QuizItem["source"], prompt = "Why?"): QuizItem {
  return { id: "q", kind: "mcq", concept: "exports", prompt, choices: ["a", "b"], answerIndex: 0, source, origin: "structural" };
}

describe("questionTarget (X7)", () => {
  it("picks the declaration at or before the line", () => {
    const target = questionTarget(item({ path: "src/math.ts", line: 7 }), MAP);
    expect(target?.entry).toMatchObject({ kind: "function", name: "mul", line: 6 });
    expect(target?.path).toBe("src/math.ts");
  });

  it("falls back to a backticked name in the prompt when there is no line", () => {
    const target = questionTarget(item({ path: "src/math.ts" }, "What does `add` return?"), MAP);
    expect(target?.entry).toMatchObject({ kind: "function", name: "add", line: 1 });
  });

  it("falls back to the prompt when the line is above every declaration", () => {
    const target = questionTarget(item({ path: "src/math.ts", line: 0 }, "What does `mul` return?"), MAP);
    expect(target?.entry?.name).toBe("mul");
  });

  it("finds a class and a method", () => {
    expect(questionTarget(item({ path: "src/box.ts", line: 1 }), MAP)?.entry).toMatchObject({ kind: "class", name: "Box" });
    expect(questionTarget(item({ path: "src/box.ts", line: 2 }), MAP)?.entry).toMatchObject({ kind: "method", name: "open", className: "Box" });
    expect(questionTarget(item({ path: "src/box.ts" }, "What does `Box.close` do?"), MAP)?.entry).toMatchObject({ kind: "method", name: "close" });
  });

  it("gives the file only when nothing matches", () => {
    const target = questionTarget(item({ path: "src/math.ts" }, "No names here"), MAP);
    expect(target).toEqual({ path: "src/math.ts", anchorId: entryAnchorId("src/math.ts") });
  });

  it("is undefined for a path that is not in the map, and normalises paths", () => {
    expect(questionTarget(item({ path: "src/other.ts", line: 1 }), MAP)).toBeUndefined();
    expect(questionTarget(item({ path: "./src//math.ts", line: 1 }), MAP)?.path).toBe("src/math.ts");
  });

  it("makes anchor ids from a hash", () => {
    expect(entryAnchorId("src/math.ts")).toMatch(/^map-[0-9a-f]{8}$/);
    expect(entryAnchorId("src/math.ts", "function:add")).toMatch(/^map-[0-9a-f]{8}$/);
    expect(entryAnchorId("src/math.ts")).not.toBe(entryAnchorId("src/math.ts", "function:add"));
    expect(entryAnchorId('x" onclick="y')).toMatch(/^map-[0-9a-f]{8}$/);
  });
});

describe("questionTarget property", () => {
  it("W8: undefined only for a path outside the map; an entry is a real declaration with its line; deterministic", () => {
    const arbSourcePath = fc.constantFrom("src/f0.ts", "src/f1.ts", "src/other.ts", "./src/f0.ts", "src//f2.ts", "src/f3.ts");
    fc.assert(
      fc.property(arbMap, arbItems(3), arbSourcePath, fc.option(fc.integer({ min: -3, max: 300 }), { nil: undefined }), (map, items, path, line) => {
        const base = items[0]!;
        const question: QuizItem = { ...base, source: line === undefined ? { path } : { path, line } };
        const target = questionTarget(question, map);
        expect(questionTarget(question, map)).toEqual(target);

        const file = map.files.find((candidate) => candidate.path === normalisePath(path));
        expect(target === undefined).toBe(file === undefined);
        if (target === undefined || file === undefined) return;
        expect(target.path).toBe(file.path);
        const entry = target.entry;
        if (entry === undefined) return;
        const lines =
          entry.kind === "function"
            ? file.functions.filter((fn) => fn.name === entry.name).map((fn) => fn.line)
            : entry.kind === "class"
              ? file.classes.filter((cls) => cls.name === entry.name).map((cls) => cls.line)
              : file.classes.filter((cls) => cls.name === entry.className).flatMap((cls) => cls.methods.filter((m) => m.name === entry.name).map((m) => m.line));
        expect(lines).toContain(entry.line);
      }),
    );
  });
});
