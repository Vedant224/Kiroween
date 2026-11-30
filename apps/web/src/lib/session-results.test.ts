// Tests for grading with fallback, quiz and review endings, and target details. Not in the design's list; they cover the glue between the screens and core.
import fc from "fast-check";
import { buildStructureMap, emptyState } from "@seance/core";
import type { AssembledQuiz, QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
import { flowReducer, startFlow } from "./answer-flow.js";
import type { AnswerFlow } from "./answer-flow.js";
import { gradeAnswer } from "./grade-answer.js";
import { questionTarget, targetDetails } from "./question-target.js";
import { SAVE_FAILED_NOTE, dueForToday, finishQuizRun, finishReviewRun, reviewItems } from "./session-results.js";
import { arbItems } from "./test-support/arb.js";

const NOW = new Date(2026, 10, 30, 12, 0, 0);
const KEYWORD = { servedBy: "keyword", local: true } as const;

/** Answers every question wrongly (choice index off by one, explain graded 0) and ends the flow. */
function finishWrong(items: QuizItem[]): AnswerFlow {
  let flow = startFlow(items);
  for (const item of items) {
    flow =
      item.kind === "explain"
        ? flowReducer(flowReducer(flow, { type: "submit", answer: "nothing" }), { type: "graded", score: 0, rough: true, feedback: "", gradedBy: KEYWORD })
        : flowReducer(flow, { type: "choose", index: (item.answerIndex + 1) % item.choices.length });
    flow = flowReducer(flow, { type: "next" });
  }
  return flow;
}

const EXPLAIN: QuizItem = {
  id: "e1",
  kind: "explain",
  concept: "data-flow",
  prompt: "Explain what `add` does.",
  source: { path: "src/math.ts", line: 1 },
  origin: "ai",
  rubric: { keyPoints: ["adds the two numbers together", "returns the sum"] },
};

describe("gradeAnswer", () => {
  it("uses the API grade when the call works", async () => {
    const reply = { score: 0.8, feedback: "Good.", rough: false, servedBy: "gemini", model: "g-1" };
    const fake = (async () => new Response(JSON.stringify(reply), { status: 200 })) as unknown as typeof fetch;
    expect(await gradeAnswer(EXPLAIN, "it adds numbers", { fetch: fake })).toEqual({
      score: 0.8,
      rough: false,
      feedback: "Good.",
      gradedBy: { servedBy: "gemini", model: "g-1", local: false },
    });
  });

  it("grades by keywords and says why when the API fails", async () => {
    const fake = (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    const result = await gradeAnswer(EXPLAIN, "it adds the two numbers together and returns the sum", { fetch: fake });
    expect(result).toMatchObject({ rough: true, feedback: "Seance API unavailable (HTTP 503); graded by keywords.", gradedBy: { servedBy: "keyword", local: true } });
    expect(result.score).toBeGreaterThan(0);
  });

  it("grades by keywords when the network fails", async () => {
    const fake = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    const result = await gradeAnswer(EXPLAIN, "zzz", { fetch: fake });
    expect(result.feedback).toBe("Seance API unavailable (network); graded by keywords.");
    expect(result.score).toBe(0);
  });
});

describe("finishQuizRun", () => {
  const quiz = (questions: QuizItem[]): AssembledQuiz => ({ questions, servedBy: "gemini", model: "g-1", local: false });

  it("adds missed questions as cards and records the last result", () => {
    fc.assert(
      fc.property(arbItems(5), (items) => {
        const result = finishQuizRun({ flow: finishWrong(items), quiz: quiz(items), source: "demo", state: emptyState(), now: NOW });
        expect(result.summary.missed.length).toBeGreaterThan(0);
        expect(Object.keys(result.state.cards).length).toBeGreaterThan(0);
        expect(result.cardsLine).toMatch(/^\d+ new review cards?, first review \d{4}-\d{2}-\d{2}$/);
        expect(result.lastResult).toMatchObject({ servedBy: "gemini", model: "g-1", local: false, questions: items.length, source: "demo" });
        expect(result.lastResult.score).toBeGreaterThanOrEqual(0);
        expect(result.lastResult.score).toBeLessThanOrEqual(1);
      }),
    );
  });

  it("says so when no card was added", () => {
    const items: QuizItem[] = [{ id: "m", kind: "mcq", concept: "exports", prompt: "p", choices: ["a", "b"], answerIndex: 0, source: { path: "src/m.ts", line: 1 }, origin: "ai" }];
    let flow = flowReducer(startFlow(items), { type: "choose", index: 0 });
    flow = flowReducer(flow, { type: "next" });
    const result = finishQuizRun({ flow, quiz: quiz(items), source: "paste", state: emptyState(), now: NOW });
    expect(result.cardsLine).toBe("No new review cards.");
    expect(result.summary.gate.understood).toBe(true);
  });

  it("refuses an unfinished flow", () => {
    const items = fc.sample(arbItems(2), 1)[0]!;
    expect(() => finishQuizRun({ flow: startFlow(items), quiz: quiz(items), source: "demo", state: emptyState(), now: NOW })).toThrow(RangeError);
  });

  it("has a fixed save-failure message", () => {
    expect(SAVE_FAILED_NOTE).toBe("Could not save review cards (browser storage is full or blocked).");
  });
});

describe("review run", () => {
  it("asks due cards with their key as id and moves them on", () => {
    const items = fc.sample(arbItems(4), 1)[0]!.map((item, index) => ({ ...item, id: "ai:mcq:0", prompt: `Prompt ${index}?` }));
    const quizState = finishQuizRun({
      flow: finishWrong(items.map((item, index) => ({ ...item, id: `q${index}` }))),
      quiz: { questions: items, servedBy: "structural", local: true },
      source: "paste",
      state: emptyState(),
      now: new Date(2026, 10, 1),
    }).state;
    const { due, invalid } = dueForToday(quizState, NOW);
    expect(invalid).toBe(0);
    expect(due.length).toBeGreaterThan(0);
    const review = reviewItems(due);
    expect(review.map((item) => item.id)).toEqual(due.map((entry) => entry.key));

    let flow = startFlow(review);
    for (const item of review) {
      flow =
        item.kind === "explain"
          ? flowReducer(flowReducer(flow, { type: "submit", answer: "x" }), { type: "graded", score: 1, rough: false, feedback: "", gradedBy: KEYWORD })
          : flowReducer(flow, { type: "choose", index: item.answerIndex });
      flow = flowReducer(flow, { type: "next" });
    }
    const finished = finishReviewRun({ flow, state: quizState, now: NOW });
    expect(finished.reviewed).toBe(review.length);
    for (const entry of due) expect(finished.state.cards[entry.key]).toMatchObject({ reviews: entry.card.reviews + 1 });
    expect(finished.nextDue).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("targetDetails", () => {
  const map = buildStructureMap([
    { path: "src/m.ts", content: 'import { log } from "./l";\nexport async function load(id: string) {\n  log(id);\n}\nexport class Box {\n  open(a: number, b: number) {\n    log(a);\n  }\n}\n' },
  ]);
  const item = (line: number | undefined): QuizItem => ({
    id: "q",
    kind: "mcq",
    concept: "exports",
    prompt: "Why?",
    choices: ["a", "b"],
    answerIndex: 0,
    source: line === undefined ? { path: "src/m.ts" } : { path: "src/m.ts", line },
    origin: "ai",
  });

  it("describes a function, a class and a method", () => {
    expect(targetDetails(questionTarget(item(2), map)!, map)).toEqual(["function load, line 2", "1 parameter, async, exported", "calls: log"]);
    expect(targetDetails(questionTarget(item(5), map)!, map)).toEqual(["class Box, line 5", "methods: open"]);
    expect(targetDetails(questionTarget(item(6), map)!, map)).toEqual(["method Box.open, line 6", "2 parameters", "calls: log"]);
  });

  it("lists the exports of the file when the question has no entry", () => {
    const target = questionTarget({ ...item(undefined), prompt: "Nothing named" }, map)!;
    expect(targetDetails(target, map)).toEqual(["exports: Box, load"]);
  });
});
