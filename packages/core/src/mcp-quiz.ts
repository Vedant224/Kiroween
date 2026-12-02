// The quiz sessions of the Seance MCP server (Task 11): open a quiz, accept one answer at a time, drop idle sessions.
// Pure: the clock (in ms) and the quiz ids are passed in, and the store is never changed in place.
// A question's answer, rubric and model answer leave this module only in the reveal of an accepted answer.
import type { QuizItem } from "./ai-schemas.js";
import { AI_LIMITS } from "./ai-schemas.js";
import { MCP_LIMITS, isSafeRelativePath } from "./mcp-tools.js";
import { answerChoice, answerGraded, currentQuestion, isComplete, startSession, type QuizSession } from "./quiz-session.js";
import { toPlainText } from "./terminal-text.js";

export interface PublicQuestion {
  id: string;
  number: number;
  total: number;
  kind: "choice" | "explain";
  concept: string;
  path: string | null;
  prompt: string;
  /** Changed Dec 2 after manual test: numbered from 1, so the agent shows these numbers and sends `choiceNumber` back. */
  choices: { number: number; text: string }[] | null;
}
export interface McpQuiz {
  id: string;
  session: QuizSession;
  pendingId: string | null; // the pending quiz id seen at start_quiz
  attempt: number; // the attempt seen at start_quiz
  lastUsedMs: number;
}
export interface McpQuizStore {
  readonly quizzes: readonly McpQuiz[];
}
/** Exactly one of `choiceNumber` (1-based, as shown), `choiceText` (exact text of a shown choice) or `text` (explain). */
export type SubmitInput = {
  quizId: string;
  questionId: string;
  choiceNumber?: number;
  choiceText?: string;
  text?: string;
  grade?: { score: number; feedback: string };
};
/** What an accepted answer shows. An explain `score` is a whole percent (0-100). */
export type Reveal =
  | { kind: "choice"; correct: boolean; answer: string }
  | { kind: "explain"; score: number; feedback: string; keyPoints: string[]; modelAnswer: string | null };
export type SubmitResult =
  | { type: "error"; code: "unknown-quiz" | "wrong-question" | "bad-answer" | "invalid-input"; currentId?: string }
  | { type: "accepted"; store: McpQuizStore; reveal: Reveal; next: PublicQuestion | null; finished?: McpQuiz };

export function emptyStore(): McpQuizStore {
  return { quizzes: [] };
}

/**
 * The id the caller sees and sends back: `q1` to `qN` by position (changed after review). The internal id is never shown,
 * because a structural id can hold the correct choice text.
 */
export function shownQuestionId(number: number): string {
  return `q${number}`;
}
/** The question as the caller may see it: a whitelist copy without the answer index, rubric or model answer. */
export function publicQuestion(item: QuizItem, number: number, total: number): PublicQuestion {
  const path = item.source?.path;
  return {
    id: shownQuestionId(number),
    number,
    total,
    kind: item.kind === "explain" ? "explain" : "choice",
    concept: item.concept,
    path: path !== undefined && isSafeRelativePath(path) ? toPlainText(path) : null,
    prompt: toPlainText(item.prompt, { keepNewlines: true }),
    choices: item.kind === "explain" ? null : item.choices.map((choice, index) => ({ number: index + 1, text: toPlainText(choice) })),
  };
}

/**
 * The 0-based index of the choice the caller means, or undefined when it names none. `choiceNumber` is 1-based; `choiceText`
 * must equal one shown choice exactly (and only one: repeated texts are ambiguous).
 */
function pickedIndex(choices: readonly string[], input: { choiceNumber?: number; choiceText?: string }): number | undefined {
  if (input.choiceNumber !== undefined) {
    const number = input.choiceNumber;
    return Number.isInteger(number) && number >= 1 && number <= choices.length ? number - 1 : undefined;
  }
  const shown = choices.map((choice) => toPlainText(choice));
  const matches = shown.flatMap((text, index) => (text === input.choiceText ? [index] : []));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Drops sessions idle for more than 60 minutes, then the least recently used ones beyond 4. */
export function pruneStore(store: McpQuizStore, nowMs: number): McpQuizStore {
  const live = store.quizzes.filter((quiz) => nowMs - quiz.lastUsedMs <= MCP_LIMITS.sessionIdleMs);
  if (live.length <= MCP_LIMITS.maxSessions) return live.length === store.quizzes.length ? store : { quizzes: live };
  // Keep the most recently used; a tie keeps the later entry.
  const ranked = live.map((quiz, index) => ({ quiz, index })).sort((a, b) => b.quiz.lastUsedMs - a.quiz.lastUsedMs || b.index - a.index);
  const keep = new Set(ranked.slice(0, MCP_LIMITS.maxSessions).map((entry) => entry.index));
  return { quizzes: live.filter((_quiz, index) => keep.has(index)) };
}

/** The session with this id, if the store has it. */
export function findQuiz(store: McpQuizStore, quizId: string): McpQuiz | undefined {
  return store.quizzes.find((quiz) => quiz.id === quizId);
}

/**
 * Opens a quiz and returns its first public question. Idle sessions go first; a fifth session pushes out the least recently
 * used one; an existing session with the same id is replaced. Throws RangeError for 0 or more than 10 questions (from `startSession`).
 */
export function openQuiz(
  store: McpQuizStore,
  input: { id: string; nowMs: number; questions: readonly QuizItem[]; pendingId: string | null; attempt: number },
): { store: McpQuizStore; quiz: McpQuiz; first: PublicQuestion } {
  const session = startSession(input.questions);
  const quiz: McpQuiz = { id: input.id, session, pendingId: input.pendingId, attempt: input.attempt, lastUsedMs: input.nowMs };
  const pruned = pruneStore(store, input.nowMs);
  const others = pruned.quizzes.filter((entry) => entry.id !== input.id);
  const next = pruneStore({ quizzes: [...others, quiz] }, input.nowMs);
  const first = currentQuestion(session) as QuizItem; // startSession guarantees at least one question
  return { store: next, quiz, first: publicQuestion(first, 1, session.questions.length) };
}

function percent(score: number): number {
  return Math.round(score * 100);
}

/**
 * Accepts one answer for the current question of a live quiz. Order of checks: exactly one of choiceNumber, choiceText and text, a live quiz,
 * the current question id, the answer form. An explain answer needs `grade`, computed by the caller (keyword grading).
 * Never changes the store it is given; a rejected call returns an error and nothing else.
 */
export function submitAnswer(store: McpQuizStore, input: SubmitInput, nowMs: number): SubmitResult {
  const given = [input.choiceNumber, input.choiceText, input.text].filter((value) => value !== undefined).length;
  if (given !== 1) return { type: "error", code: "invalid-input" };
  const live = pruneStore(store, nowMs);
  const quiz = findQuiz(live, input.quizId);
  const question = quiz === undefined ? undefined : currentQuestion(quiz.session);
  if (quiz === undefined || question === undefined) return { type: "error", code: "unknown-quiz" };
  const shownId = shownQuestionId(quiz.session.outcomes.length + 1);
  if (input.questionId !== shownId) return { type: "error", code: "wrong-question", currentId: shownId };

  let session: QuizSession;
  let reveal: Reveal;
  try {
    if (question.kind === "explain") {
      if (input.text === undefined || input.grade === undefined) return { type: "error", code: "bad-answer" };
      session = answerGraded(quiz.session, input.grade.score, true);
      reveal = {
        kind: "explain",
        score: percent(input.grade.score),
        feedback: toPlainText(input.grade.feedback, { maxChars: AI_LIMITS.maxFeedbackChars }),
        keyPoints: (question.rubric?.keyPoints ?? []).map((point) => toPlainText(point)),
        modelAnswer: question.rubric?.modelAnswer === undefined ? null : toPlainText(question.rubric.modelAnswer, { keepNewlines: true }),
      };
    } else {
      if (input.text !== undefined) return { type: "error", code: "bad-answer" };
      const picked = pickedIndex(question.choices, input);
      if (picked === undefined) return { type: "error", code: "bad-answer" };
      const answered = answerChoice(quiz.session, picked);
      session = answered.session;
      reveal = { kind: "choice", correct: answered.correct, answer: toPlainText(question.choices[answered.correctIndex] ?? "") };
    }
  } catch (error) {
    if (error instanceof RangeError) return { type: "error", code: "bad-answer" };
    throw error;
  }

  const updated: McpQuiz = { ...quiz, session, lastUsedMs: nowMs };
  const others = live.quizzes.filter((entry) => entry.id !== quiz.id);
  if (isComplete(session)) return { type: "accepted", store: { quizzes: others }, reveal, next: null, finished: updated };
  const upcoming = currentQuestion(session) as QuizItem; // not complete, so there is one
  const position = session.outcomes.length + 1;
  // Keep the quiz where it was in the list.
  const quizzes = live.quizzes.map((entry) => (entry.id === quiz.id ? updated : entry));
  return { type: "accepted", store: { quizzes }, reveal, next: publicQuestion(upcoming, position, session.questions.length) };
}
