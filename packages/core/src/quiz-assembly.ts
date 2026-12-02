// Quiz assembly (Task 9): turns the hosted API's quiz reply, or no reply at all, into the questions the web app asks.
// Pure: same rule as the CLI's hosted backend (cut to 5, top up 1-4 with structural questions, structural only without a reply).
import { QuizItemSchema } from "./ai-schemas.js";
import type { QuizItem } from "./ai-schemas.js";
import { fillQuiz } from "./ai-check.js";
import type { QuizResponse } from "./api-schemas.js";
import { generateStructuralQuestions } from "./structural-questions.js";
import type { StructureMap } from "./structure-map.js";

/** How many questions a quiz has. */
export const QUIZ_SIZE = 5;

export interface AssembledQuiz {
  /** 0 to 5 questions with unique ids; each passes `QuizItemSchema`. */
  questions: QuizItem[];
  servedBy: QuizResponse["servedBy"];
  model?: string;
  /** True when the questions were built in the browser because the API gave no usable reply. */
  local: boolean;
}

/** Valid items only, first one wins for a repeated id. */
function validUnique(items: readonly unknown[]): QuizItem[] {
  const seen = new Set<string>();
  const result: QuizItem[] = [];
  for (const item of items) {
    const parsed = QuizItemSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    result.push(parsed.data);
  }
  return result;
}

/** Structural questions of the map as quiz items. */
function structuralItems(map: StructureMap, seed: number, attempt: number): QuizItem[] {
  const questions = generateStructuralQuestions(map, { count: QUIZ_SIZE, seed, attempt });
  return validUnique(questions.map((question) => ({ ...question, origin: "structural" })));
}

/**
 * `reply` is the parsed `/api/quiz` reply, or `null` when the request failed or had no valid question.
 * No reply: structural questions only. 5 or more questions: the first 5. 1 to 4: topped up with structural questions.
 */
export function assembleQuiz(reply: QuizResponse | null, map: StructureMap, options: { seed: number; attempt: number }): AssembledQuiz {
  if (reply === null) {
    return { questions: structuralItems(map, options.seed, options.attempt), servedBy: "structural", local: true };
  }
  const fromReply = validUnique(reply.questions);
  const questions =
    fromReply.length >= QUIZ_SIZE
      ? fromReply.slice(0, QUIZ_SIZE)
      : validUnique(fillQuiz(fromReply, generateStructuralQuestions(map, { count: QUIZ_SIZE * 2, seed: options.seed, attempt: options.attempt }))).slice(0, QUIZ_SIZE);
  const assembled: AssembledQuiz = { questions, servedBy: reply.servedBy, local: false };
  if (reply.model !== undefined) assembled.model = reply.model;
  return assembled;
}
