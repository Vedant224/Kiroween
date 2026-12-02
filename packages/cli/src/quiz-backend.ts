// Where `seance quiz` and `seance review` get their questions and grades from: structural questions and keyword grading
// (no network), the user's own AI providers through @seance/ai, or the Seance hosted API (Task 8), all behind the same interface.
import { generateQuiz, gradeExplanation, type ChainConfig, type ClientFactory } from "@seance/ai";
import {
  AI_LIMITS,
  BLANK_ANSWER_FEEDBACK,
  DECISIONS_PATH,
  QuizItemSchema,
  decisionPromptText,
  fillQuiz,
  fitQuizFiles,
  generateStructuralQuestions,
  isBlankAnswer,
  keywordGrade,
  parseGradeResponse,
  parseQuizResponse,
} from "@seance/core";
import type { DecisionEntry, QuizItem, QuizSource, SourceFile, StructureMap } from "@seance/core";
import type { HostedApi } from "./hosted-api.js";

export interface QuizInput {
  map: StructureMap;
  files: SourceFile[];
  seed: number;
  attempt: number;
  /** The latest DECISIONS.md entry (with Chose and Why). Only the backends that send code use it; the structural one ignores it. */
  decision?: DecisionEntry;
}
export interface QuizBackend {
  source: QuizSource;
  /** True when making a quiz or grading sends code or answers to another machine. */
  sendsCode: boolean;
  /** The configured provider names (`gemini, nvidia`), or `none`. Never keys or URLs. */
  label: string;
  /** Where code and answers go, for the notice lines: `your AI providers (gemini)` or `the Seance API (host)`; `this computer` when nothing is sent. */
  destination: string;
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
  if (isBlankAnswer(answer)) return { score: 0, feedback: BLANK_ANSWER_FEEDBACK, rough: false };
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
    destination: "this computer",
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

/** The hosted backend: asks the Seance API, and uses the structural questions or keyword grading when the API fails (requirements 9.7, 9.8). */
function hostedBackend(hosted: HostedApi, warn: (line: string) => void): QuizBackend {
  const local = structuralBackend("structural");
  return {
    source: "hosted",
    sendsCode: true,
    label: hosted.host,
    destination: `the Seance API (${hosted.host})`,
    makeQuiz: async (input) => {
      const fallback = await local.makeQuiz(input);
      // The decision text is sent and counted in the body size only when there is a decision; its question may then point at DECISIONS.md.
      const decision = input.decision === undefined ? undefined : decisionPromptText(input.decision);
      const fit = fitQuizFiles(input.files, { seed: input.seed, attempt: input.attempt, ...(decision === undefined ? {} : { decision }) });
      if (fit.files.length === 0) return fallback;
      const reply = await hosted.post("/api/quiz", { files: fit.files, seed: input.seed, attempt: input.attempt, ...(decision === undefined ? {} : { decision }) });
      const sentPaths = fit.files.map((file) => file.path);
      const parsed = reply.ok ? parseQuizResponse(reply.json, decision === undefined ? sentPaths : [...sentPaths, DECISIONS_PATH]) : null;
      if (parsed === null) {
        warn(`Seance API unavailable (${reply.ok ? "invalid reply" : reply.reason}); questions from the code structure`);
        return fallback;
      }
      // 1-4 valid questions are topped up with local structural ones, as for the local AI chain; more than 5 are cut to 5 (changed after review).
      const questions = parsed.questions.length >= QUESTION_COUNT ? parsed.questions.slice(0, QUESTION_COUNT) : fillQuiz(parsed.questions, generateStructuralQuestions(input.map, { count: QUESTION_COUNT * 2, seed: input.seed, attempt: input.attempt }));
      return { questions, servedBy: parsed.servedBy, ...(parsed.model === undefined ? {} : { model: parsed.model }) };
    },
    grade: async (item, answer) => {
      const text = answer.slice(0, AI_LIMITS.maxAnswerChars);
      explainRubric(item);
      if (isBlankAnswer(text)) return gradeByKeywords(item, text); // a blank answer is a sure 0: nothing is sent
      const reply = await hosted.post("/api/grade", { item, answer: text });
      const parsed = reply.ok ? parseGradeResponse(reply.json) : null;
      if (parsed === null) {
        warn(`Seance API unavailable (${reply.ok ? "invalid reply" : reply.reason}); graded by keywords`);
        return gradeByKeywords(item, text);
      }
      return { score: parsed.score, feedback: parsed.feedback, rough: parsed.rough };
    },
  };
}

/**
 * Makes the backend for a source. `local-ai` calls `generateQuiz` and `gradeExplanation`, which fall back on their own.
 * `hosted` needs `deps.hosted`; `deps.warn` receives the "API unavailable" lines.
 */
export function createBackend(
  source: QuizSource,
  deps: { config: ChainConfig; clientFactory?: ClientFactory; hosted?: HostedApi; warn?: (line: string) => void },
): QuizBackend {
  if (source === "hosted") {
    if (deps.hosted === undefined) throw new RangeError("the hosted source needs a HostedApi");
    return hostedBackend(deps.hosted, deps.warn ?? (() => undefined));
  }
  if (source !== "local-ai") return structuralBackend(source);
  const chain = deps.clientFactory === undefined ? { config: deps.config } : { config: deps.config, clientFactory: deps.clientFactory };
  return {
    source,
    sendsCode: true,
    label: providerLabel(deps.config),
    destination: `your AI providers (${providerLabel(deps.config)})`,
    makeQuiz: async (input) => {
      const quiz = await generateQuiz({ map: input.map, files: input.files, seed: input.seed, attempt: input.attempt, ...(input.decision === undefined ? {} : { decision: input.decision }) }, chain);
      return { questions: quiz.questions, servedBy: quiz.servedBy, ...(quiz.model === undefined ? {} : { model: quiz.model }) };
    },
    grade: async (item, answer) => {
      const grade = await gradeExplanation(item, answer, chain);
      return { score: grade.score, feedback: grade.feedback, rough: grade.rough };
    },
  };
}
