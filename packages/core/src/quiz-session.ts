// A quiz run in memory (Task 7): where the questions come from, the answers given so far, quality for SM-2,
// choice reshuffling and the result lines. Pure: the CLI asks the questions and passes the answers in.
import { QuizItemSchema, type QuizItem } from "./ai-schemas.js";
import { gateDecision, type GateMode, type GateResult } from "./gate.js";
import { EXPLAIN_MISS_BELOW, scoreQuiz, type QuizAnswer, type QuizResult } from "./scoring.js";
import type { Quality } from "./sm2.js";
import { fnv1a32 } from "./structural-questions.js";

/** Where a quiz comes from. `hosted` (Task 8) is the Seance API. */
export type QuizSource = "offline" | "local-ai" | "hosted" | "structural";

/** `--offline` wins; else the user's own provider keys; else the hosted API when its URL is set; else structural questions only. */
export function pickQuizSource(input: { offline: boolean; providerCount: number; hostedUrl?: URL }): QuizSource {
  if (input.offline) return "offline";
  if (input.providerCount > 0) return "local-ai";
  return input.hostedUrl === undefined ? "structural" : "hosted";
}

/** One answered question. `rough` marks a keyword grade. */
export type AnswerOutcome =
  | { questionId: string; kind: "choice"; choiceIndex: number; correct: boolean }
  | { questionId: string; kind: "graded"; score: number; rough: boolean };

export interface QuizSession {
  readonly questions: readonly QuizItem[];
  readonly outcomes: readonly AnswerOutcome[];
}

const MAX_SESSION_QUESTIONS = 10;

/** Starts a session. Throws RangeError for 0 or more than 10 questions, a repeated id or an item that fails `QuizItemSchema`. */
export function startSession(questions: readonly QuizItem[]): QuizSession {
  if (questions.length === 0 || questions.length > MAX_SESSION_QUESTIONS) {
    throw new RangeError(`a quiz needs 1 to ${MAX_SESSION_QUESTIONS} questions, got ${questions.length}`);
  }
  const ids = new Set<string>();
  for (const item of questions) {
    if (!QuizItemSchema.safeParse(item).success) throw new RangeError("a question does not match the quiz item schema");
    if (ids.has(item.id)) throw new RangeError(`duplicate question id: ${item.id}`);
    ids.add(item.id);
  }
  return { questions: [...questions], outcomes: [] };
}

export function isComplete(session: QuizSession): boolean {
  return session.outcomes.length >= session.questions.length;
}

/** The question to ask next, or undefined when every question has an answer. */
export function currentQuestion(session: QuizSession): QuizItem | undefined {
  return session.questions[session.outcomes.length];
}

function requireCurrent(session: QuizSession): QuizItem {
  const question = currentQuestion(session);
  if (question === undefined) throw new RangeError("the quiz is already complete");
  return question;
}

/** Records the answer to the current choice question. Throws RangeError when complete, for an explain question or an index outside the choices. */
export function answerChoice(session: QuizSession, choiceIndex: number): { session: QuizSession; correct: boolean; correctIndex: number } {
  const question = requireCurrent(session);
  if (question.kind === "explain") throw new RangeError(`question ${question.id} is an explain question and needs a graded answer`);
  if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= question.choices.length) {
    throw new RangeError(`choiceIndex must be an integer in 0..${question.choices.length - 1}, got ${String(choiceIndex)}`);
  }
  const correct = choiceIndex === question.answerIndex;
  const outcome: AnswerOutcome = { questionId: question.id, kind: "choice", choiceIndex, correct };
  return { session: { questions: session.questions, outcomes: [...session.outcomes, outcome] }, correct, correctIndex: question.answerIndex };
}

/** Records the grade of the current explain question. Throws RangeError when complete, for a choice question or a score outside [0, 1]. */
export function answerGraded(session: QuizSession, score: number, rough: boolean): QuizSession {
  const question = requireCurrent(session);
  if (question.kind !== "explain") throw new RangeError(`question ${question.id} is a choice question and needs a choice answer`);
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    throw new RangeError(`score must be a finite number in [0, 1], got ${String(score)}`);
  }
  const outcome: AnswerOutcome = { questionId: question.id, kind: "graded", score, rough };
  return { questions: session.questions, outcomes: [...session.outcomes, outcome] };
}

/** SM-2 quality of one answer: choice right 4, wrong 1; explain by score. Below 3 means the question was missed. */
export function qualityFor(outcome: AnswerOutcome): Quality {
  if (outcome.kind === "choice") return outcome.correct ? 4 : 1;
  const score = outcome.score;
  if (score >= 0.9) return 5;
  if (score >= 0.7) return 4;
  if (score >= EXPLAIN_MISS_BELOW) return 3;
  if (score >= 0.25) return 2;
  return score > 0 ? 1 : 0;
}

export interface QuizSummary {
  result: QuizResult;
  gate: GateResult;
  passMark: number;
  mode: GateMode;
  /** Missed questions in question order (quality below 3). */
  missed: QuizItem[];
}

function toAnswer(outcome: AnswerOutcome): QuizAnswer {
  return outcome.kind === "choice"
    ? { questionId: outcome.questionId, kind: "choice", choiceIndex: outcome.choiceIndex }
    : { questionId: outcome.questionId, kind: "graded", score: outcome.score };
}

/** Scores a finished session and applies the gate. Throws RangeError when a question has no answer yet. */
export function finishSession(session: QuizSession, gate: { mode: GateMode; passMark: number }): QuizSummary {
  if (!isComplete(session)) throw new RangeError("the quiz is not complete");
  const result = scoreQuiz([...session.questions], session.outcomes.map(toAnswer));
  const missed = session.questions.filter((_question, index) => {
    const outcome = session.outcomes[index];
    return outcome !== undefined && qualityFor(outcome) < 3;
  });
  return { result, gate: gateDecision(result.score, gate.passMark, gate.mode), passMark: gate.passMark, mode: gate.mode, missed };
}

/**
 * The same question with its choices in another order for each `attempt`, so a retake cannot be passed by position.
 * Attempt 0 and explain questions are returned unchanged. Indexes are tracked, so equal choice texts are safe.
 */
export function reorderChoices(item: QuizItem, attempt: number): QuizItem {
  if (!Number.isSafeInteger(attempt) || attempt < 0) throw new RangeError(`attempt must be a safe integer >= 0, got ${String(attempt)}`);
  if (item.kind === "explain" || attempt === 0) return item;
  const order = item.choices
    .map((text, index) => ({ index, hash: fnv1a32(`${attempt}|${item.id}|${index}#${text}`) }))
    .sort((a, b) => a.hash - b.hash || a.index - b.index);
  return { ...item, choices: order.map((entry) => entry.index).map((index) => item.choices[index] as string), answerIndex: order.findIndex((entry) => entry.index === item.answerIndex) };
}

function percent(value: number): number {
  return Math.round(value * 100);
}

const GATE_LINES: Record<GateResult["reason"], string> = {
  passed: "Passed.",
  "soft-below": "Allowed, but not understood yet. Run seance review when cards are due.",
  "strict-below": "Not passed. Run seance quiz again to retake it (choices reshuffled).",
  "gate-off": "Gate is off.",
};

/** The result lines printed after a quiz (design "Output"). `cards` says what `applyQuizResult` did. */
export function formatQuizResult(summary: QuizSummary, cards: { added: number; notAdded: number; firstReview?: string }): string[] {
  const lines = [`Score: ${percent(summary.result.score)}% (pass mark ${percent(summary.passMark)}%).`, GATE_LINES[summary.gate.reason]];
  const concepts = summary.result.missedConcepts.join(", ");
  if (summary.missed.length > 0) {
    if (cards.added > 0) {
      lines.push(`Missed: ${concepts}. ${cards.added} new review ${cards.added === 1 ? "card" : "cards"}, first review ${cards.firstReview ?? "tomorrow"}.`);
    } else if (cards.notAdded > 0) {
      lines.push(`Missed: ${concepts}.`);
    } else {
      lines.push(`Missed: ${concepts}. Existing review cards updated.`);
    }
  }
  if (cards.notAdded > 0) {
    lines.push(`${cards.notAdded} missed ${cards.notAdded === 1 ? "question" : "questions"} not saved as cards (state file full)`);
  }
  return lines;
}
