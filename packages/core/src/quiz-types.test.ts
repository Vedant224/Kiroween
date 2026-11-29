// Type tests for the optional QuizQuestion fields (Task 4, req 7.1). `npm run typecheck` is what checks them.
import { describe, expect, it } from "vitest";
import { scoreQuiz, type QuizQuestion, type StructuralQuestion } from "./index.js";

describe("QuizQuestion optional fields", () => {
  it("accepts structural questions and an explain question with a rubric", () => {
    const structural: StructuralQuestion[] = [
      {
        id: "async-pick:fetchUser",
        concept: "async-functions",
        kind: "mcq",
        choices: ["fetchUser", "format"],
        answerIndex: 0,
        prompt: "In `a.ts`, which function is async?",
        source: { path: "a.ts", line: 3 },
      },
    ];
    const explain: QuizQuestion = {
      id: "ai:explain:0",
      concept: "state",
      kind: "explain",
      prompt: "Explain what the cache does.",
      rubric: { keyPoints: ["stores results", "avoids repeat work"], modelAnswer: "It remembers results." },
    };
    const quiz: QuizQuestion[] = [...structural, explain];
    expect(scoreQuiz(quiz, []).total).toBe(2);
  });

  it("still accepts the old shapes without the new fields", () => {
    const old: QuizQuestion[] = [
      { id: "a", concept: "c", kind: "mcq", choices: ["x", "y"], answerIndex: 1 },
      { id: "b", concept: "c", kind: "explain" },
    ];
    expect(scoreQuiz(old, []).total).toBe(2);
  });
});
