// Where `seance quiz` and `seance review` get their questions and grades from: structural questions and keyword grading
// (no network), or the user's own AI providers through @seance/ai. Task 8 adds a hosted backend behind the same interface.
import { generateQuiz, gradeExplanation, type ChainConfig, type ClientFactory } from "@seance/ai";
import { AI_LIMITS, QuizItemSchema, generateStructuralQuestions, keywordGrade } from "@seance/core";
import type { QuizItem, QuizSource, SourceFile, StructureMap } from "@seance/core";

export interface QuizInput {
  map: StructureMap;
  files: SourceFile[];
  seed: number;
  attempt: number;
}
export interface QuizBackend {
  source: QuizSource;
  /** True when making a quiz or grading sends code or answers to another machine. */
  sendsCode: boolean;
  /** The configured provider names (`gemini, nvidia`), or `none`. Never keys or URLs. */
  label: string;
  makeQuiz(input: QuizInput): Promise<{ questions: QuizItem[]; servedBy: string; model?: string }>;
  grade(item: QuizItem, answer: string): Promise<{ score: number; feedback: string; rough: boolean }>;
}

const QUESTION_COUNT = 5;

/** Provider names without repeats, in chain order. */
function providerLabel(config: ChainConfig): string {
  const names = [...new Set(config.providers.map((provider) => provider.name))];
  return names.length === 0 ? "none" : names.join(", ");
}

function explainRubric(item: QuizItem): { keyPoints: string[] } {
  if (item.kind !== "explain" || item.rubric === undefined) throw new RangeError("grade needs an explain question with a rubric");
  return item.rubric;
}

/** Grades by keywords only (no network). A blank answer is a sure 0. */
function gradeByKeywords(item: QuizItem, answer: string): { score: number; feedback: string; rough: boolean } {
  const rubric = explainRubric(item);
  if (answer.length > AI_LIMITS.maxAnswerChars) throw new RangeError("the answer is too long");
  if (answer.trim() === "") return { score: 0, feedback: "No answer was given.", rough: false };
  const { score, covered } = keywordGrade(rubric, answer);
  const missing = rubric.keyPoints.filter((_point, index) => !covered.includes(index));
  const head = `Matched ${covered.length} of ${rubric.keyPoints.length} key points by keywords.`;
  const tail = missing.length > 0 ? ` Not found: ${missing.join("; ")}.` : "";
  return { score, feedback: `${head}${tail}`.slice(0, AI_LIMITS.maxFeedbackChars), rough: true };
}

function structuralBackend(source: "offline" | "structural"): QuizBackend {
  return {
    source,
    sendsCode: false,
    label: "none",
    makeQuiz: async (input) => {
      const questions: QuizItem[] = [];
      for (const question of generateStructuralQuestions(input.map, { count: QUESTION_COUNT, seed: input.seed, attempt: input.attempt })) {
        const item = QuizItemSchema.safeParse({ ...question, origin: "structural" });
        if (item.success) questions.push(item.data as QuizItem);
      }
      return { questions, servedBy: "structural" };
    },
    grade: async (item, answer) => gradeByKeywords(item, answer),
  };
}

/** Makes the backend for a source. `local-ai` calls `generateQuiz` and `gradeExplanation`, which fall back on their own. */
export function createBackend(source: QuizSource, deps: { config: ChainConfig; clientFactory?: ClientFactory }): QuizBackend {
  if (source !== "local-ai") return structuralBackend(source);
  const chain = deps.clientFactory === undefined ? { config: deps.config } : { config: deps.config, clientFactory: deps.clientFactory };
  return {
    source,
    sendsCode: true,
    label: providerLabel(deps.config),
    makeQuiz: async (input) => {
      const quiz = await generateQuiz(input, chain);
      return { questions: quiz.questions, servedBy: quiz.servedBy, ...(quiz.model === undefined ? {} : { model: quiz.model }) };
    },
    grade: async (item, answer) => {
      const grade = await gradeExplanation(item, answer, chain);
      return { score: grade.score, feedback: grade.feedback, rough: grade.rough };
    },
  };
}
