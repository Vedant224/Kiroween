// Test helper (not part of the app): fast-check generators for quiz items, outcomes and structure maps used by the web tests.
// Web tests do not import core's own test-support folder, so the few generators they need live here.
import fc from "fast-check";
import { QUIZ_CONCEPTS } from "@seance/core";
import type { AnswerOutcome, ClassEntry, FileEntry, FunctionEntry, MethodEntry, QuizItem, StructureMap } from "@seance/core";

const NAMES = ["add", "mul", "load", "save", "User", "Cart", "Box", "fetchAll"];
const concept = fc.constantFrom(...QUIZ_CONCEPTS);
const prompt = fc.constantFrom("What does `add` return?", "Which file exports `load`?", "Explain `save`.", "Why is `Cart` a class?");
const source = fc.record({ path: fc.constantFrom("src/f0.ts", "src/f1.ts", "src/other.ts"), line: fc.option(fc.integer({ min: 1, max: 300 }), { nil: undefined }) });
const choiceText = fc.constantFrom("a", "b", "c", "src/f0.ts", "add(a, b)");

const choiceItem = fc
  .record({
    concept,
    prompt,
    source,
    origin: fc.constantFrom<"ai" | "structural">("ai", "structural"),
    kind: fc.constantFrom<"mcq" | "what-if">("mcq", "what-if"),
    choices: fc.array(choiceText, { minLength: 2, maxLength: 4 }),
    pick: fc.nat(3),
  })
  .map(({ pick, choices, ...rest }) => ({ ...rest, choices, answerIndex: pick % choices.length }));

const explainItem = fc.record({
  concept,
  prompt,
  source,
  origin: fc.constantFrom<"ai" | "structural">("ai", "structural"),
  kind: fc.constant<"explain">("explain"),
  rubric: fc.record({ keyPoints: fc.array(fc.constantFrom("adds numbers", "returns the sum", "saves the user"), { minLength: 1, maxLength: 3 }) }),
});

/** Removes keys whose value is undefined, so items equal their JSON round trip. */
function clean<T extends object>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 1 to `max` valid items with unique ids (`q0`, `q1`, ...), a mix of choice and explain questions. */
export function arbItems(max = 8): fc.Arbitrary<QuizItem[]> {
  return fc
    .array(fc.oneof(choiceItem, explainItem), { minLength: 1, maxLength: max })
    .map((items) => items.map((item, index) => clean({ ...item, id: `q${index}` }) as QuizItem));
}

/** One wrong answer per question: a wrong choice, or a graded score of 0. */
export function wrongOutcomes(items: readonly QuizItem[]): AnswerOutcome[] {
  return items.map((item): AnswerOutcome => {
    if (item.kind === "explain") return { questionId: item.id, kind: "graded", score: 0, rough: false };
    const choiceIndex = (item.answerIndex + 1) % item.choices.length;
    return { questionId: item.id, kind: "choice", choiceIndex, correct: false };
  });
}

function fnEntry(name: string, line: number): FunctionEntry {
  return { name, params: 1, plainParams: true, async: false, exported: true, line, calls: [], calledNames: [], mentionedNames: [] };
}

function methodEntry(name: string, line: number): MethodEntry {
  return { name, params: 0, plainParams: true, async: false, static: false, line, calls: [], calledNames: [], mentionedNames: [] };
}

const line = fc.integer({ min: 1, max: 200 });
const name = fc.constantFrom(...NAMES);

const arbFunction: fc.Arbitrary<FunctionEntry> = fc.tuple(name, line).map(([n, l]) => fnEntry(n, l));
const arbClass: fc.Arbitrary<ClassEntry> = fc
  .tuple(name, line, fc.array(fc.tuple(name, line), { maxLength: 3 }))
  .map(([n, l, methods]) => ({ name: n, exported: true, line: l, accessors: [], methods: methods.map(([mn, ml]) => methodEntry(mn, ml)) }));

const arbFile = (index: number): fc.Arbitrary<FileEntry> =>
  fc.tuple(fc.array(arbFunction, { maxLength: 5 }), fc.array(arbClass, { maxLength: 5 })).map(([functions, classes]) => ({
    path: `src/f${index}.ts`,
    language: "typescript",
    lines: 200,
    parsed: true,
    errors: [],
    imports: [],
    exports: [],
    functions,
    classes,
    commonjsExports: [],
    hasUnknownExports: false,
  }));

/** A map of 0 to 4 files `src/f0.ts`, ... with 0 to 5 functions and classes each (names from a small alphabet, repeats allowed). */
export const arbMap: fc.Arbitrary<StructureMap> = fc
  .integer({ min: 0, max: 4 })
  .chain((count) => fc.tuple(...Array.from({ length: count }, (_, index) => arbFile(index))))
  .map((files) => ({ schemaVersion: 1 as const, files }));
