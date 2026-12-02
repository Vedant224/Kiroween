// generateQuiz: asks the provider chain for a quiz about a structure map. If no provider gives a good
// answer, it returns the structural (no-AI) questions instead. It never fails because of a provider.
import { buildQuizMessages, checkAiQuiz, fillQuiz, generateStructuralQuestions, hasChoice, QuizItemSchema } from "@seance/core";
import type { DecisionEntry, QuizItem, SourceFile, StructuralQuestion, StructureMap } from "@seance/core";
import { runChain } from "./chain.js";
import type { Attempt, ChainDeps } from "./chain.js";
import type { ProviderName } from "./providers.js";

export interface QuizInput {
  map: StructureMap;
  files: SourceFile[];
  /** Picks which structural questions appear. Default 0. */
  seed?: number;
  /** Changes only the order of the choices on a retake. Default 0. */
  attempt?: number;
  /** The latest DECISIONS.md entry. Used only when it has Chose and Why; otherwise ignored. */
  decision?: DecisionEntry;
}

export interface Quiz {
  questions: QuizItem[];
  servedBy: ProviderName | "structural";
  /** The model that answered; left out when `servedBy` is `structural`. */
  model?: string;
  attempts: Attempt[];
  unconfigured: ProviderName[];
}

const QUIZ_SIZE = 5;
// Reasoning tokens of a reasoning model count against max_tokens (1 300-1 600 measured), so leave room for the answer.
const QUIZ_MAX_TOKENS = 6_000;

/** Keeps only questions that fit the output schema (the structural ones can have very long names). */
function onlyValid(questions: QuizItem[]): QuizItem[] {
  return questions.filter((q) => QuizItemSchema.safeParse(q).success);
}

function structuralItems(questions: StructuralQuestion[]): QuizItem[] {
  return questions.map((q): QuizItem => ({ ...q, origin: "structural" }));
}

/**
 * Makes a quiz of up to 5 questions. Throws a RangeError for a map that is not `schemaVersion: 1`
 * (or a bad seed or attempt) before any provider is called. Everything else is handled: the result says who served it.
 */
export async function generateQuiz(input: QuizInput, deps: ChainDeps): Promise<Quiz> {
  const { map, files, seed = 0, attempt = 0 } = input;
  const decision = input.decision !== undefined && hasChoice(input.decision) ? input.decision : undefined;
  if (map?.schemaVersion !== 1) throw new RangeError("the structure map must have schemaVersion 1");

  // The structural questions are made first: they validate seed and attempt, and they are the fallback.
  // Ten, not five: `fillQuiz` skips structural questions about a subject the AI questions already cover (changed Dec 2 after manual test).
  const structural = generateStructuralQuestions(map, { count: QUIZ_SIZE * 2, seed, attempt });
  const unconfigured = deps.config.unconfigured;

  const request = { messages: buildQuizMessages(map, files, decision), maxTokens: QUIZ_MAX_TOKENS };
  const chain = await runChain(request, (json) => checkAiQuiz(json, map, { seed, attempt, ...(decision === undefined ? {} : { decision }) }), deps);

  // Questions that do not fit the output schema are dropped first, on both sides. Then `fillQuiz` tops the AI quiz up
  // from the valid structural questions, so a dropped question is replaced and the quiz still has 5 where possible.
  const validStructural = structural.filter((q) => QuizItemSchema.safeParse({ ...q, origin: "structural" }).success);
  if (chain.ok) {
    // 3 or 4 AI questions are topped up with structural ones; 5 are used as they are.
    const questions = fillQuiz(onlyValid(chain.value), validStructural);
    return { questions, servedBy: chain.servedBy, model: chain.model, attempts: chain.attempts, unconfigured };
  }
  // Valid first, then the first 5 (changed Dec 2 after review): cutting to 5 first lost a slot for every invalid question.
  return { questions: structuralItems(validStructural.slice(0, QUIZ_SIZE)), servedBy: "structural", attempts: chain.attempts, unconfigured };
}
