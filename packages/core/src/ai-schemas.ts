// zod schemas and size limits for everything an AI model sends back (quiz questions, grades).
// Pure: no network or env. Model output is never trusted until it passes one of these schemas.
import { z } from "zod";
import type { QuizQuestion } from "./scoring.js";
import type { StructuralConcept } from "./structural-questions.js";

/** The concepts the structural questions test. A type test keeps this list equal to `StructuralConcept`. */
export const STRUCTURAL_CONCEPTS = [
  "exports",
  "imports",
  "call-graph",
  "classes",
  "async-functions",
  "parameters",
] as const satisfies readonly StructuralConcept[];

/** Extra concepts an AI question may test (they have no structural question). */
export const EXTRA_CONCEPTS = ["error-handling", "data-flow", "state", "side-effects"] as const;

/** The concepts of questions about code (the quiz prompt lists these). */
export const CODE_CONCEPTS = [...STRUCTURAL_CONCEPTS, ...EXTRA_CONCEPTS] as const;
/** The concept of the one question about the latest DECISIONS.md entry (AI only, never structural). */
export const DECISION_CONCEPT = "decision" as const;
export const QUIZ_CONCEPTS = [...CODE_CONCEPTS, DECISION_CONCEPT] as const;
export type QuizConcept = (typeof QUIZ_CONCEPTS)[number];

/** A quiz question as it leaves `generateQuiz`: always has a prompt and says where it came from. */
export type QuizItem = QuizQuestion & {
  prompt: string;
  concept: QuizConcept;
  origin: "ai" | "structural";
};

/** Every size limit of the AI chain in one place (bytes unless the name says chars). */
export const AI_LIMITS = {
  maxContentBytes: 65_536, // largest model reply we will JSON.parse
  maxExcerptBytes: 24_576, // source code sent to the model
  maxSummaryBytes: 8_192, // map summary sent to the model
  minCutBytes: 1_024, // do not cut a file shorter than this
  maxAnswerChars: 2_000, // longest student answer
  maxFeedbackChars: 500,
  maxModelAnswerChars: 600,
  maxQuestions: 8, // questions we read from one reply
  minAiQuestions: 3, // fewer valid AI questions than this is not a quiz
} as const;

const conceptSchema = z.enum(QUIZ_CONCEPTS);
const textSchema = (max: number) => z.string().min(1).max(max);

const rubricSchema = z.object({
  keyPoints: z.array(z.string().min(3).max(200)).min(1).max(5),
  modelAnswer: z.string().max(AI_LIMITS.maxModelAnswerChars).optional(),
});

/** `{ questions: [...] }`. Each question is checked on its own later, so one bad item does not sink the rest. */
export const AiEnvelopeSchema = z.object({
  questions: z.array(z.unknown()).max(AI_LIMITS.maxQuestions),
});

// Fields every AI question has. `refs` are names from the map that the question is about.
const aiQuestionBase = {
  prompt: textSchema(400),
  concept: conceptSchema,
  refs: z.array(textSchema(200)).min(1).max(5),
  source: z.object({ path: textSchema(300), line: z.int().optional() }),
};

const aiChoiceQuestion = z.object({
  ...aiQuestionBase,
  kind: z.enum(["mcq", "what-if"]),
  choices: z.array(textSchema(160)).min(2).max(4),
  answer: textSchema(160), // the model gives the answer text; we work out the index ourselves
});

// `rubric` is optional here on purpose: a missing rubric is dropped by the semantic check (req 3.3).
const aiExplainQuestion = z.object({
  ...aiQuestionBase,
  kind: z.literal("explain"),
  rubric: rubricSchema.optional(),
});

export const AiQuestionSchema = z.discriminatedUnion("kind", [aiChoiceQuestion, aiExplainQuestion]);
export type AiQuestion = z.infer<typeof AiQuestionSchema>;

/**
 * The grader answers with the key points it found (by index) and short feedback, never a score.
 * Repeated indexes are merged, so `[0, 0, 0, 0, 0, 0]` is a valid reply; the raw list may hold 20 entries at most.
 */
export const AiGradeSchema = z.object({
  covered: z
    .array(z.int().min(0).max(4))
    .max(20)
    .transform((indexes) => [...new Set(indexes)]),
  feedback: z.string().max(AI_LIMITS.maxFeedbackChars),
});

// The shape of a finished quiz question. Used by tests and later by the hosted API (Task 8).
// Limits are looser than the AI ones because structural questions contain real (long) file and function names.
const itemBase = {
  id: textSchema(400),
  concept: conceptSchema,
  prompt: textSchema(1_000),
  source: z.object({ path: textSchema(500), line: z.int().optional() }),
  origin: z.enum(["ai", "structural"]),
};

const itemChoice = z
  .object({
    ...itemBase,
    kind: z.enum(["mcq", "what-if"]),
    choices: z.array(textSchema(500)).min(2).max(4),
    answerIndex: z.int().min(0),
  })
  .refine((q) => q.answerIndex < q.choices.length, { message: "answerIndex is outside choices" });

const itemExplain = z.object({ ...itemBase, kind: z.literal("explain"), rubric: rubricSchema });

export const QuizItemSchema = z.union([itemChoice, itemExplain]);
