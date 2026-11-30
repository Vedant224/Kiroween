// Tests for the answer flow: example X6 and property W7.
import fc from "fast-check";
import { finishSession } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
import { MAX_FLOW_ITEMS, flowReducer, startFlow, toSession } from "./answer-flow.js";
import type { AnswerFlow, FlowAction } from "./answer-flow.js";
import { arbItems } from "./test-support/arb.js";

const MCQ: QuizItem = {
  id: "q1",
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  choices: ["src/a.ts", "src/math.ts", "src/b.ts"],
  answerIndex: 1,
  source: { path: "src/math.ts", line: 1 },
  origin: "structural",
};

const EXPLAIN: QuizItem = {
  id: "q2",
  kind: "explain",
  concept: "data-flow",
  prompt: "Explain what `add` does.",
  source: { path: "src/math.ts", line: 1 },
  origin: "ai",
  rubric: { keyPoints: ["adds two numbers"] },
};

const KEYWORD = { servedBy: "keyword", local: true } as const;

describe("flowReducer (X6)", () => {
  it("walks a choice question and an explain question to the end", () => {
    let flow = startFlow([MCQ, EXPLAIN]);
    expect(flow).toMatchObject({ index: 0, phase: "asking", outcomes: [], reveals: [] });

    flow = flowReducer(flow, { type: "choose", index: 0 });
    expect(flow.phase).toBe("revealed");
    expect(flow.reveals[0]).toEqual({ kind: "choice", choiceIndex: 0, correct: false, correctIndex: 1 });

    expect(flowReducer(flow, { type: "choose", index: 1 })).toBe(flow);
    flow = flowReducer(flow, { type: "next" });
    expect(flow).toMatchObject({ index: 1, phase: "asking" });

    expect(flowReducer(flow, { type: "submit", answer: "  " })).toBe(flow);
    flow = flowReducer(flow, { type: "submit", answer: "it adds two numbers" });
    expect(flow).toMatchObject({ phase: "grading", pendingAnswer: "it adds two numbers" });

    flow = flowReducer(flow, { type: "graded", score: 0.6, rough: true, feedback: "ok", gradedBy: KEYWORD });
    expect(flow.phase).toBe("revealed");
    expect(flow).not.toHaveProperty("pendingAnswer");
    expect(flow.reveals[1]).toEqual({ kind: "graded", answer: "it adds two numbers", score: 0.6, rough: true, feedback: "ok", gradedBy: KEYWORD });

    flow = flowReducer(flow, { type: "next" });
    expect(flow.phase).toBe("done");

    const summary = finishSession(toSession(flow), { mode: "soft", passMark: 0.7 });
    expect(summary.result.score).toBeCloseTo(0.3, 5);
    expect(summary.gate).toMatchObject({ understood: false, reason: "soft-below" });
  });

  it("ignores actions that do not fit", () => {
    const flow = startFlow([MCQ, EXPLAIN]);
    expect(flowReducer(flow, { type: "next" })).toBe(flow);
    expect(flowReducer(flow, { type: "submit", answer: "x" })).toBe(flow);
    expect(flowReducer(flow, { type: "choose", index: 3 })).toBe(flow);
    expect(flowReducer(flow, { type: "choose", index: 1.5 })).toBe(flow);
    expect(flowReducer(flow, { type: "graded", score: 1, rough: false, feedback: "", gradedBy: KEYWORD })).toBe(flow);
  });

  it("refuses a score outside 0..1 and cuts long feedback to 500 characters", () => {
    const flow = flowReducer(startFlow([EXPLAIN]), { type: "submit", answer: "x" });
    expect(flowReducer(flow, { type: "graded", score: 1.2, rough: false, feedback: "", gradedBy: KEYWORD })).toBe(flow);
    expect(flowReducer(flow, { type: "graded", score: Number.NaN, rough: false, feedback: "", gradedBy: KEYWORD })).toBe(flow);
    const graded = flowReducer(flow, { type: "graded", score: 1, rough: false, feedback: "f".repeat(900), gradedBy: KEYWORD });
    const reveal = graded.reveals[0];
    expect(reveal?.kind === "graded" && reveal.feedback.length).toBe(500);
  });

  it("refuses an answer over 2 000 characters", () => {
    const flow = startFlow([EXPLAIN]);
    expect(flowReducer(flow, { type: "submit", answer: "a".repeat(2_001) })).toBe(flow);
    expect(flowReducer(flow, { type: "submit", answer: "a".repeat(2_000) }).phase).toBe("grading");
  });
});

describe("startFlow and toSession", () => {
  it("rejects bad input", () => {
    expect(() => startFlow([])).toThrow(RangeError);
    expect(() => startFlow([MCQ, MCQ])).toThrow(RangeError);
    expect(() => startFlow([{ ...MCQ, answerIndex: 9 }])).toThrow(RangeError);
    const many = Array.from({ length: MAX_FLOW_ITEMS + 1 }, (_, index) => ({ ...MCQ, id: `q${index}` }));
    expect(() => startFlow(many)).toThrow(RangeError);
    expect(startFlow(many.slice(0, MAX_FLOW_ITEMS)).items).toHaveLength(MAX_FLOW_ITEMS);
  });

  it("makes a session only from a finished flow", () => {
    expect(() => toSession(startFlow([MCQ]))).toThrow(RangeError);
  });
});

/** Whether the action fits the state, worked out on its own so the reducer is checked against it. */
function fits(flow: AnswerFlow, action: FlowAction): boolean {
  const item = flow.items[flow.index];
  if (item === undefined) return false;
  switch (action.type) {
    case "choose":
      return flow.phase === "asking" && item.kind !== "explain" && Number.isInteger(action.index) && action.index >= 0 && action.index < item.choices.length;
    case "submit":
      return flow.phase === "asking" && item.kind === "explain" && action.answer.trim() !== "" && action.answer.length <= 2_000;
    case "graded":
      return flow.phase === "grading" && Number.isFinite(action.score) && action.score >= 0 && action.score <= 1;
    case "next":
      return flow.phase === "revealed";
  }
}

const arbAction: fc.Arbitrary<FlowAction> = fc.oneof(
  fc.integer({ min: -2, max: 5 }).map((index): FlowAction => ({ type: "choose", index })),
  fc.oneof(fc.constant(""), fc.constant("  "), fc.string({ maxLength: 20 }), fc.constant("a".repeat(2_001))).map((answer): FlowAction => ({ type: "submit", answer })),
  fc
    .tuple(fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom(-1, 2, Number.NaN, Number.POSITIVE_INFINITY)), fc.boolean(), fc.string({ maxLength: 30 }))
    .map(([score, rough, feedback]): FlowAction => ({ type: "graded", score, rough, feedback, gradedBy: KEYWORD })),
  fc.constant<FlowAction>({ type: "next" }),
);

describe("flowReducer properties", () => {
  it("W7: any action sequence keeps the flow consistent, and misfits change nothing", () => {
    fc.assert(
      fc.property(arbItems(8), fc.array(arbAction, { maxLength: 40 }), (items, actions) => {
        let flow = startFlow(items);
        for (const action of actions) {
          const next = flowReducer(flow, action);
          expect(next !== flow).toBe(fits(flow, action));
          flow = next;
          expect(flow.outcomes.length).toBe(flow.reveals.length);
          expect(flow.outcomes.length).toBeLessThanOrEqual(items.length);
          flow.outcomes.forEach((outcome, index) => expect(outcome.questionId).toBe(items[index]!.id));
          if (flow.phase === "done") expect(flow.outcomes.length).toBe(items.length);
          if (flow.outcomes.length === items.length) expect(["revealed", "done"]).toContain(flow.phase);
          if (flow.phase === "grading") expect(flow.pendingAnswer).toBeDefined();
          else expect(flow.pendingAnswer).toBeUndefined();
        }
      }),
    );
  });

  it("W7: answering and moving on for each item always reaches done and can be scored", () => {
    fc.assert(
      fc.property(arbItems(8), (items) => {
        let flow = startFlow(items);
        for (const item of items) {
          flow =
            item.kind === "explain"
              ? flowReducer(flowReducer(flow, { type: "submit", answer: "some answer" }), { type: "graded", score: 0.5, rough: true, feedback: "ok", gradedBy: KEYWORD })
              : flowReducer(flow, { type: "choose", index: 0 });
          flow = flowReducer(flow, { type: "next" });
        }
        expect(flow.phase).toBe("done");
        const summary = finishSession(toSession(flow), { mode: "soft", passMark: 0.7 });
        expect(summary.result.score).toBeGreaterThanOrEqual(0);
        expect(summary.result.score).toBeLessThanOrEqual(1);
      }),
    );
  });
});
