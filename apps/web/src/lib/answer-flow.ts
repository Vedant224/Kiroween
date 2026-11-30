// The answer flow of a quiz or a review: one question at a time, from "asking" through "grading" and "revealed" to "done".
// A pure reducer: an action that does not fit the current state returns the very same object, and nothing here throws except startFlow and toSession.
import { QuizItemSchema } from "@seance/core";
import type { AnswerOutcome, GradeResponse, QuizItem, QuizSession } from "@seance/core";

export type GradedBy = { servedBy: GradeResponse["servedBy"]; model?: string; local: boolean };

export type Reveal =
  | { kind: "choice"; choiceIndex: number; correct: boolean; correctIndex: number }
  | { kind: "graded"; answer: string; score: number; rough: boolean; feedback: string; gradedBy: GradedBy };

export type FlowPhase = "asking" | "grading" | "revealed" | "done";

export interface AnswerFlow {
  readonly items: readonly QuizItem[];
  /** The current question. */
  readonly index: number;
  readonly phase: FlowPhase;
  /** The explain answer being graded; set only in the "grading" phase. */
  readonly pendingAnswer?: string;
  readonly outcomes: readonly AnswerOutcome[];
  readonly reveals: readonly Reveal[];
}

export type FlowAction =
  | { type: "choose"; index: number }
  | { type: "submit"; answer: string }
  | { type: "graded"; score: number; rough: boolean; feedback: string; gradedBy: GradedBy }
  | { type: "next" };

/** Most questions in one flow: a quiz has 5, a review at most 20 cards. */
export const MAX_FLOW_ITEMS = 20;
const MAX_ANSWER_CHARS = 2_000;
const MAX_FEEDBACK_CHARS = 500;

/** Starts a flow. Throws RangeError for 0 or too many items, an invalid item or a repeated id. */
export function startFlow(items: readonly QuizItem[]): AnswerFlow {
  if (items.length < 1 || items.length > MAX_FLOW_ITEMS) throw new RangeError(`a flow needs 1 to ${MAX_FLOW_ITEMS} questions, got ${items.length}`);
  const ids = new Set<string>();
  for (const item of items) {
    if (!QuizItemSchema.safeParse(item).success) throw new RangeError("a question does not match the quiz item schema");
    if (ids.has(item.id)) throw new RangeError(`duplicate question id: ${item.id}`);
    ids.add(item.id);
  }
  return { items: [...items], index: 0, phase: "asking", outcomes: [], reveals: [] };
}

export function flowReducer(flow: AnswerFlow, action: FlowAction): AnswerFlow {
  const item = flow.items[flow.index];
  if (item === undefined) return flow;

  switch (action.type) {
    case "choose": {
      if (flow.phase !== "asking" || item.kind === "explain") return flow;
      if (!Number.isInteger(action.index) || action.index < 0 || action.index >= item.choices.length) return flow;
      const correct = action.index === item.answerIndex;
      return {
        ...flow,
        phase: "revealed",
        outcomes: [...flow.outcomes, { questionId: item.id, kind: "choice", choiceIndex: action.index, correct }],
        reveals: [...flow.reveals, { kind: "choice", choiceIndex: action.index, correct, correctIndex: item.answerIndex }],
      };
    }
    case "submit": {
      if (flow.phase !== "asking" || item.kind !== "explain") return flow;
      if (typeof action.answer !== "string" || action.answer.trim() === "" || action.answer.length > MAX_ANSWER_CHARS) return flow;
      return { ...flow, phase: "grading", pendingAnswer: action.answer };
    }
    case "graded": {
      if (flow.phase !== "grading" || flow.pendingAnswer === undefined) return flow;
      if (typeof action.score !== "number" || !Number.isFinite(action.score) || action.score < 0 || action.score > 1) return flow;
      if (typeof action.feedback !== "string") return flow;
      const { pendingAnswer, ...rest } = flow;
      return {
        ...rest,
        phase: "revealed",
        outcomes: [...flow.outcomes, { questionId: item.id, kind: "graded", score: action.score, rough: action.rough }],
        reveals: [
          ...flow.reveals,
          { kind: "graded", answer: pendingAnswer, score: action.score, rough: action.rough, feedback: action.feedback.slice(0, MAX_FEEDBACK_CHARS), gradedBy: action.gradedBy },
        ],
      };
    }
    case "next": {
      if (flow.phase !== "revealed") return flow;
      if (flow.outcomes.length >= flow.items.length) return { ...flow, phase: "done" };
      return { ...flow, index: flow.index + 1, phase: "asking" };
    }
  }
}

/** The finished flow as a quiz session for `finishSession`. Throws RangeError unless the phase is "done". */
export function toSession(flow: AnswerFlow): QuizSession {
  if (flow.phase !== "done") throw new RangeError("the quiz is not finished");
  return { questions: flow.items, outcomes: flow.outcomes };
}
