// Tests for assembleQuiz: example X10 and property W1 of the web-app spec.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { QuizItemSchema } from "./ai-schemas.js";
import type { QuizItem } from "./ai-schemas.js";
import type { QuizResponse } from "./api-schemas.js";
import { QUIZ_SIZE, assembleQuiz } from "./quiz-assembly.js";
import { buildStructureMap } from "./structure-map.js";
import { subjectKey } from "./quiz-subjects.js";
import { checkAiQuiz } from "./ai-check.js";
import { fixtureFiles, fixtureMap, validQuizJson } from "./test-support/ai-fixtures.js";
import { arbQuiz } from "./test-support/arb-quiz.js";
import { arbProject, toSourceFiles } from "./test-support/arb-project.js";

/** Moves every question's source into a file of the map. */
function repath(items: QuizItem[], path: string): QuizItem[] {
  return items.map((item) => ({ ...item, source: { ...item.source, path } }));
}

describe("assembleQuiz examples", () => {
  it("X10: no reply gives local structural questions", () => {
    const quiz = assembleQuiz(null, fixtureMap, { seed: 1, attempt: 0 });
    expect(fixtureFiles).toHaveLength(4);
    expect(quiz.questions.length).toBeGreaterThanOrEqual(1);
    expect(quiz.questions.length).toBeLessThanOrEqual(QUIZ_SIZE);
    expect(quiz.questions.every((q) => q.origin === "structural")).toBe(true);
    expect(quiz.servedBy).toBe("structural");
    expect(quiz.local).toBe(true);
    expect(quiz.model).toBeUndefined();
  });

  it("X10: a reply with 7 valid items gives its first 5 in order", () => {
    const items = fc.sample(arbQuiz.filter((quiz) => quiz.length >= 7), 1)[0]!.slice(0, 7);
    const reply: QuizResponse = { questions: repath(items, "src/math.ts"), servedBy: "gemini", model: "gemini-test" };
    const quiz = assembleQuiz(reply, fixtureMap, { seed: 1, attempt: 0 });
    expect(quiz.questions.map((q) => q.id)).toEqual(items.slice(0, 5).map((q) => q.id));
    expect(quiz).toMatchObject({ servedBy: "gemini", model: "gemini-test", local: false });
  });

  // Changed Dec 2 after manual test: an AI question and a structural top-up asked about the same function.
  it("a topped-up quiz has no two questions about the same concept and subject (20 seeds)", () => {
    const checked = checkAiQuiz(validQuizJson(), fixtureMap, { seed: 0, attempt: 0 });
    if (!checked.ok) throw new Error("fixture quiz must be valid");
    const reply: QuizResponse = { questions: checked.value.slice(0, 3), servedBy: "gemini" };
    for (let seed = 0; seed < 20; seed += 1) {
      const quiz = assembleQuiz(reply, fixtureMap, { seed, attempt: 0 });
      const keys = quiz.questions.map((q) => subjectKey(q)).filter((key): key is string => key !== undefined);
      expect(new Set(keys).size, `seed ${seed}`).toBe(keys.length);
      expect(quiz.questions.length).toBeGreaterThanOrEqual(3);
    }
  });
  it("tops up a short reply with structural questions", () => {
    const [first] = fc.sample(arbQuiz, 1)[0]!;
    const reply: QuizResponse = { questions: repath([first!], "src/math.ts"), servedBy: "nvidia" };
    const quiz = assembleQuiz(reply, fixtureMap, { seed: 1, attempt: 0 });
    expect(quiz.questions.length).toBeGreaterThan(1);
    expect(quiz.questions.length).toBeLessThanOrEqual(QUIZ_SIZE);
    expect(quiz.questions.some((q) => q.origin === "structural")).toBe(true);
    expect(quiz.servedBy).toBe("nvidia");
  });

  it("gives no questions for a map with nothing to ask about", () => {
    const empty = buildStructureMap([{ path: "notes.ts", content: "const x = 1;\n" }]);
    expect(assembleQuiz(null, empty, { seed: 0, attempt: 0 }).questions).toEqual([]);
  });
});

describe("assembleQuiz properties", () => {
  it("W1: at most 5 unique valid questions, local only without a reply, first 5 kept for a long reply", () => {
    const arbReply = fc.oneof(
      fc.constant(null),
      arbQuiz.chain((items) =>
        fc.constantFrom("gemini", "nvidia", "openrouter", "structural").map((servedBy): QuizResponse => ({ questions: items, servedBy })),
      ),
    );
    fc.assert(
      fc.property(arbReply, arbProject, fc.nat(1000), fc.nat(5), (reply, project, seed, attempt) => {
        const map = buildStructureMap(toSourceFiles(project));
        const path = project.files[0]!.path;
        const fixed = reply === null ? null : { ...reply, questions: repath(reply.questions, path) };
        const quiz = assembleQuiz(fixed, map, { seed, attempt });
        expect(quiz.questions.length).toBeLessThanOrEqual(QUIZ_SIZE);
        expect(new Set(quiz.questions.map((q) => q.id)).size).toBe(quiz.questions.length);
        for (const q of quiz.questions) expect(QuizItemSchema.safeParse(q).success).toBe(true);
        expect(quiz.local).toBe(fixed === null);
        if (fixed === null) {
          expect(quiz.servedBy).toBe("structural");
          expect(quiz.questions.every((q) => q.origin === "structural")).toBe(true);
        } else if (fixed.questions.length >= QUIZ_SIZE) {
          expect(quiz.questions.map((q) => q.id)).toEqual(fixed.questions.slice(0, QUIZ_SIZE).map((q) => q.id));
        }
      }),
    );
  });
});
