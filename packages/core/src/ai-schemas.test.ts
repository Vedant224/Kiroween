// Tests for ai-schemas.ts: one valid and one invalid example per schema, plus a type test for the concept list.
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AI_LIMITS,
  AiEnvelopeSchema,
  AiGradeSchema,
  AiQuestionSchema,
  CODE_CONCEPTS,
  DECISION_CONCEPT,
  EXTRA_CONCEPTS,
  QUIZ_CONCEPTS,
  QuizItemSchema,
  STRUCTURAL_CONCEPTS,
  type QuizConcept,
} from "./ai-schemas.js";
import type { StructuralConcept } from "./structural-questions.js";

const validChoice = {
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  choices: ["src/math.ts", "src/logger.ts"],
  answer: "src/math.ts",
  refs: ["add"],
  source: { path: "src/math.ts", line: 1 },
};

const validExplain = {
  kind: "explain",
  concept: "state",
  prompt: "Explain what `createUser` does.",
  refs: ["createUser"],
  source: { path: "src/user-service.ts" },
  rubric: { keyPoints: ["stores the user", "returns the new id"] },
};

describe("concept lists", () => {
  it("CODE_CONCEPTS holds the 6 structural tags plus the 4 extra ones", () => {
    expect(CODE_CONCEPTS).toHaveLength(10);
    expect(CODE_CONCEPTS).toEqual([...STRUCTURAL_CONCEPTS, ...EXTRA_CONCEPTS]);
  });
  it("QUIZ_CONCEPTS is the code concepts plus decision, and structural questions never use decision", () => {
    expect(QUIZ_CONCEPTS).toEqual([...CODE_CONCEPTS, "decision"]);
    expect(DECISION_CONCEPT).toBe("decision");
    expect(STRUCTURAL_CONCEPTS).not.toContain("decision");
  });
  it("QuizItemSchema accepts a question with concept decision", () => {
    const item = { id: "ai:mcq:0", kind: "mcq", concept: "decision", prompt: "Why was the hash manifest chosen?", source: { path: "DECISIONS.md", line: 3 }, origin: "ai", choices: ["a reason", "another reason"], answerIndex: 0 };
    expect(QuizItemSchema.safeParse(item).success).toBe(true);
  });

  // Type-only checks: `npm run typecheck` fails if a StructuralConcept is ever missing here.
  it("contains every StructuralConcept (type test)", () => {
    expectTypeOf<(typeof STRUCTURAL_CONCEPTS)[number]>().toEqualTypeOf<StructuralConcept>();
    expectTypeOf<StructuralConcept>().toExtend<QuizConcept>();
    expect(STRUCTURAL_CONCEPTS).toContain("call-graph");
  });
});

describe("AiEnvelopeSchema", () => {
  it("accepts up to 8 questions of any shape", () => {
    expect(AiEnvelopeSchema.safeParse({ questions: [1, "x", {}] }).success).toBe(true);
  });
  it("rejects 9 questions and a missing list", () => {
    expect(AiEnvelopeSchema.safeParse({ questions: new Array(9).fill({}) }).success).toBe(false);
    expect(AiEnvelopeSchema.safeParse({}).success).toBe(false);
  });
});

describe("AiQuestionSchema", () => {
  it("accepts a choice question and an explain question", () => {
    expect(AiQuestionSchema.safeParse(validChoice).success).toBe(true);
    expect(AiQuestionSchema.safeParse(validExplain).success).toBe(true);
    expect(AiQuestionSchema.safeParse({ ...validChoice, kind: "what-if" }).success).toBe(true);
  });
  it("accepts an explain question without a rubric (the semantic check drops it)", () => {
    const { rubric: _rubric, ...noRubric } = validExplain;
    expect(AiQuestionSchema.safeParse(noRubric).success).toBe(true);
  });
  it("rejects one choice, five choices, an unknown concept and an unknown kind", () => {
    expect(AiQuestionSchema.safeParse({ ...validChoice, choices: ["a"] }).success).toBe(false);
    expect(AiQuestionSchema.safeParse({ ...validChoice, choices: ["a", "b", "c", "d", "e"] }).success).toBe(false);
    expect(AiQuestionSchema.safeParse({ ...validChoice, concept: "recursion" }).success).toBe(false);
    expect(AiQuestionSchema.safeParse({ ...validChoice, kind: "essay" }).success).toBe(false);
  });
  it("rejects a prompt over 400 chars, no refs and 6 key points", () => {
    expect(AiQuestionSchema.safeParse({ ...validChoice, prompt: "x".repeat(401) }).success).toBe(false);
    expect(AiQuestionSchema.safeParse({ ...validChoice, refs: [] }).success).toBe(false);
    const sixPoints = { keyPoints: ["one one", "two two", "three", "four", "five5", "six666"] };
    expect(AiQuestionSchema.safeParse({ ...validExplain, rubric: sixPoints }).success).toBe(false);
  });
});

describe("AiGradeSchema", () => {
  it("accepts covered indexes and feedback", () => {
    expect(AiGradeSchema.safeParse({ covered: [0, 2], feedback: "Good." }).success).toBe(true);
  });
  it("merges repeated indexes, so six repeats are valid, but caps the raw list at 20 entries", () => {
    const merged = AiGradeSchema.safeParse({ covered: [0, 0, 0, 0, 0, 0], feedback: "" });
    expect(merged.success && merged.data.covered).toEqual([0]);
    expect(AiGradeSchema.safeParse({ covered: [2, 1, 2, 1, 0], feedback: "" }).data?.covered).toEqual([2, 1, 0]);
    expect(AiGradeSchema.safeParse({ covered: new Array(20).fill(1), feedback: "" }).success).toBe(true);
    expect(AiGradeSchema.safeParse({ covered: new Array(21).fill(1), feedback: "" }).success).toBe(false);
  });
  it("rejects a score-only reply, a negative index and long feedback", () => {
    expect(AiGradeSchema.safeParse({ score: 1 }).success).toBe(false);
    expect(AiGradeSchema.safeParse({ covered: [-1], feedback: "" }).success).toBe(false);
    expect(AiGradeSchema.safeParse({ covered: [], feedback: "x".repeat(AI_LIMITS.maxFeedbackChars + 1) }).success).toBe(false);
  });
});

describe("QuizItemSchema", () => {
  const item = {
    id: "ai:mcq:0",
    concept: "exports",
    kind: "mcq",
    prompt: "Which file exports `add`?",
    choices: ["src/math.ts", "src/logger.ts"],
    answerIndex: 0,
    source: { path: "src/math.ts", line: 1 },
    origin: "ai",
  };
  it("accepts a finished choice question and a finished explain question", () => {
    expect(QuizItemSchema.safeParse(item).success).toBe(true);
    const explain = { ...validExplain, id: "ai:explain:0", origin: "ai", refs: undefined };
    expect(QuizItemSchema.safeParse(explain).success).toBe(true);
  });
  it("rejects an answerIndex outside the choices and an unknown origin", () => {
    expect(QuizItemSchema.safeParse({ ...item, answerIndex: 2 }).success).toBe(false);
    expect(QuizItemSchema.safeParse({ ...item, origin: "human" }).success).toBe(false);
  });
});
