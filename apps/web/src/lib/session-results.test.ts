// Tests for grading with fallback, quiz and review endings, and target details. Not in the design's list; they cover the glue between the screens and core.
import fc from "fast-check";
import { buildStructureMap, emptyState, nextReview } from "@seance/core";
import type { AssembledQuiz, QuizItem, ReviewCard } from "@seance/core";
import { describe, expect, it } from "vitest";
import { flowReducer, startFlow } from "./answer-flow.js";
import type { AnswerFlow } from "./answer-flow.js";
import { gradeAnswer } from "./grade-answer.js";
import { questionTarget, targetDetails } from "./question-target.js";
import { SAVE_FAILED_NOTE, dueForToday, finishQuizRun, finishReviewRun, practiceCards, reviewItems } from "./session-results.js";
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

describe("practice now (changed Dec 2, release)", () => {
  // Three cards missed on Nov 1 (all due on Nov 2), then moved so that their due dates differ and all lie after NOW.
  const items: QuizItem[] = [0, 1, 2].map((index) => ({
    id: `q${index}`,
    kind: "mcq",
    concept: "exports",
    prompt: `Which file exports fn${index}?`,
    choices: ["src/a.ts", "src/b.ts", "src/c.ts"],
    answerIndex: index,
    source: { path: "src/a.ts", line: 1 },
    origin: "structural",
  }));
  const base = finishQuizRun({ flow: finishWrong(items), quiz: { questions: items, servedBy: "structural", local: true }, source: "paste", state: emptyState(), now: new Date(2026, 10, 1) }).state;
  const keys = Object.keys(base.cards).sort();
  const dates = ["2026-12-20", "2026-12-05", "2026-12-12"];
  const state = { ...base, cards: Object.fromEntries(keys.map((key, i) => [key, { ...base.cards[key]!, dueAt: dates[i % 3]! }])) };
  it("has cards but none due today", () => {
    expect(keys.length).toBeGreaterThan(1);
    expect(dueForToday(state, NOW).due).toEqual([]);
  });
  it("takes all valid cards, oldest due date first", () => {
    const practice = practiceCards(state);
    expect(practice).toHaveLength(keys.length);
    expect(practice.map((entry) => entry.card.dueAt)).toEqual(keys.map((_, i) => dates[i % 3]!).sort());
    expect(new Set(practice.map((entry) => entry.key))).toEqual(new Set(keys));
  });
  it("leaves out invalid cards, takes at most 20 and returns nothing without cards", () => {
    expect(practiceCards(emptyState())).toEqual([]);
    const broken = { ...state, cards: { ...state.cards, "bad-card": { ease: 2.5 } as never } };
    expect(practiceCards(broken)).toHaveLength(keys.length);
    const many = { ...state, cards: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i).padStart(2, "0")}`, { ...state.cards[keys[0]!]!, dueAt: "2027-01-01" }])) };
    expect(practiceCards(many)).toHaveLength(20);
  });
  it("updates a practised card with the same SM-2 function and today's date", () => {
    const practice = practiceCards(state);
    const review = reviewItems(practice);
    expect(review.map((item) => item.id)).toEqual(practice.map((entry) => entry.key));
    // Answer every card right (explain cards graded 1).
    let flow = startFlow(review);
    for (const item of review) {
      flow =
        item.kind === "explain"
          ? flowReducer(flowReducer(flow, { type: "submit", answer: "x" }), { type: "graded", score: 1, rough: false, feedback: "", gradedBy: KEYWORD })
          : flowReducer(flow, { type: "choose", index: item.answerIndex });
      flow = flowReducer(flow, { type: "next" });
    }
    const finished = finishReviewRun({ flow, state, now: NOW });
    expect(finished.reviewed).toBe(practice.length);
    for (const { key, card } of practice) {
      // A right choice is quality 4, a fully graded explain answer 5 (core `qualityFor`).
      const quality = review.find((item) => item.id === key)?.kind === "explain" ? 5 : 4;
      const expected = nextReview(card, quality, "2026-11-30");
      expect(finished.state.cards[key]).toMatchObject({ ...expected, reviews: card.reviews + 1 });
      expect(finished.state.cards[key]!.dueAt >= "2026-12-01").toBe(true); // today's date, not the old due date
    }
    expect((state.cards[practice[0]!.key] as ReviewCard).reviews).toBe(practice[0]!.card.reviews); // the input state is not changed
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
