// What happens when a quiz or a review ends: score it, update the review cards and build the last-result record.
// Pure: the finished flow, the stored state and the time come in; the new state and the texts to show come out.
import { DEFAULT_PASS_MARK, applyQuizResult, applyReviewResult, dueCards, finishSession, nextDueDate, reorderChoices } from "@seance/core";
import type { AssembledQuiz, DueCard, QuizItem, QuizSummary, ReviewOutcome, SeanceState } from "@seance/core";
import { toSession } from "./answer-flow.js";
import type { AnswerFlow } from "./answer-flow.js";
import { localDate, plural } from "./display.js";
import type { LastResult } from "./stored-state.js";

export const SAVE_FAILED_NOTE = "Could not save review cards (browser storage is full or blocked).";

export interface QuizFinish {
  summary: QuizSummary;
  state: SeanceState;
  lastResult: LastResult;
  /** `2 new review cards, first review 2026-12-01`, or `No new review cards.` */
  cardsLine: string;
}

/** Scores a finished quiz (soft gate at the default pass mark) and adds the missed questions to the review cards. */
export function finishQuizRun(input: { flow: AnswerFlow; quiz: AssembledQuiz; source: "demo" | "paste"; state: SeanceState; now: Date }): QuizFinish {
  const session = toSession(input.flow);
  const summary = finishSession(session, { mode: "soft", passMark: DEFAULT_PASS_MARK });
  const applied = applyQuizResult(input.state, {
    quizId: null,
    summary,
    session,
    today: localDate(input.now),
    at: input.now.toISOString(),
    source: input.quiz.servedBy === "structural" ? "structural" : "hosted",
  });

  const dates = applied.added.map((key) => applied.state.cards[key]?.dueAt).filter((date): date is string => date !== undefined);
  const firstReview = dates.sort()[0];
  const cardsLine = firstReview === undefined ? "No new review cards." : `${plural(applied.added.length, "new review card", "new review cards")}, first review ${firstReview}`;

  const lastResult: LastResult = {
    at: input.now.toISOString(),
    score: summary.result.score,
    understood: summary.gate.understood,
    servedBy: input.quiz.servedBy,
    local: input.quiz.local,
    questions: session.questions.length,
    missed: summary.missed.length,
    source: input.source,
  };
  if (input.quiz.model !== undefined) lastResult.model = input.quiz.model;
  return { summary, state: applied.state, lastResult, cardsLine };
}

/** The due cards as quiz items: choices reshuffled for this review, and the card key as the id (stored question ids can repeat). */
export function reviewItems(due: readonly DueCard[]): QuizItem[] {
  return due.map(({ key, card }) => ({ ...reorderChoices(card.question, card.reviews + 1), id: key }));
}

/** Every valid card for a "Practice now" run: oldest due date first, then by key, at most 20 (the cap of a due review). Due dates do not matter. */
export function practiceCards(state: SeanceState): DueCard[] {
  return dueCards(state.cards, "9999-12-31").due;
}
/** The due cards of a state for today, at most 20, with the number of invalid cards. */
export function dueForToday(state: SeanceState, now: Date): { due: DueCard[]; invalid: number } {
  return dueCards(state.cards, localDate(now));
}

export interface ReviewFinish {
  state: SeanceState;
  reviewed: number;
  nextDue: string | undefined;
}

/** Moves each reviewed card on by its answer and finds the next due date. */
export function finishReviewRun(input: { flow: AnswerFlow; state: SeanceState; now: Date }): ReviewFinish {
  const session = toSession(input.flow);
  const outcomes: ReviewOutcome[] = session.outcomes.map((outcome) => ({ key: outcome.questionId, outcome }));
  const state = applyReviewResult(input.state, outcomes, localDate(input.now));
  return { state, reviewed: outcomes.length, nextDue: nextDueDate(state.cards) };
}
