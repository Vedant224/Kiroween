// Tests for the quiz session: examples E3, E4, E9, E10, E11 (source part) and properties P2, P3, P4.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { QuizItemSchema, type QuizItem } from "./ai-schemas.js";
import { cardKey } from "./quiz-cards.js";
import {
  answerChoice,
  answerGraded,
  currentQuestion,
  finishSession,
  formatQuizResult,
  isComplete,
  pickQuizSource,
  qualityFor,
  reorderChoices,
  startSession,
  type AnswerOutcome,
  type QuizSession,
} from "./quiz-session.js";
import { EXPLAIN_MISS_BELOW, scoreQuiz } from "./scoring.js";
import { arbItem, arbQuiz, arbQuizWithOutcomes } from "./test-support/arb-quiz.js";

function mcq(id: string, concept: QuizItem["concept"] = "exports", answerIndex = 1): QuizItem {
  return { id, concept, kind: "mcq", prompt: `Question ${id}?`, source: { path: "src/a.ts", line: 1 }, origin: "structural", choices: ["a", "b", "c"], answerIndex };
}
function explain(id: string): QuizItem {
  return { id, concept: "data-flow", kind: "explain", prompt: `Explain ${id}.`, source: { path: "src/a.ts" }, origin: "ai", rubric: { keyPoints: ["reads the input", "returns a value"] } };
}

/** Plays a whole session: `picks` are choice indexes for choice questions, `scores` grades for explain questions. */
function play(questions: QuizItem[], picks: number[], scores: number[]): QuizSession {
  let session = startSession(questions);
  let pick = 0;
  let score = 0;
  for (const question of questions) {
    session = question.kind === "explain" ? answerGraded(session, scores[score++] ?? 0, false) : answerChoice(session, picks[pick++] ?? 0).session;
  }
  return session;
}

describe("pickQuizSource (E11)", () => {
  it("prefers --offline, then providers, then structural", () => {
    expect(pickQuizSource({ offline: true, providerCount: 3 })).toBe("offline");
    expect(pickQuizSource({ offline: false, providerCount: 2 })).toBe("local-ai");
    expect(pickQuizSource({ offline: false, providerCount: 0 })).toBe("structural");
  });
  it("C1: uses the hosted API only when there is a URL and no provider keys", () => {
    const hostedUrl = new URL("https://api.test");
    expect(pickQuizSource({ offline: false, providerCount: 0, hostedUrl })).toBe("hosted");
    expect(pickQuizSource({ offline: false, providerCount: 1, hostedUrl })).toBe("local-ai");
    expect(pickQuizSource({ offline: true, providerCount: 0, hostedUrl })).toBe("offline");
    expect(pickQuizSource({ offline: false, providerCount: 0 })).toBe("structural");
  });
});

describe("qualityFor (E3)", () => {
  const graded = (score: number): AnswerOutcome => ({ questionId: "q", kind: "graded", score, rough: false });
  it("rates choices 4 and 1", () => {
    expect(qualityFor({ questionId: "q", kind: "choice", choiceIndex: 0, correct: true })).toBe(4);
    expect(qualityFor({ questionId: "q", kind: "choice", choiceIndex: 0, correct: false })).toBe(1);
  });
  it("rates graded scores by band", () => {
    const table: Array<[number, number]> = [[1, 5], [0.9, 5], [0.75, 4], [0.7, 4], [0.5, 3], [0.49, 2], [0.25, 2], [0.24, 1], [0.01, 1], [0, 0]];
    for (const [score, quality] of table) expect(qualityFor(graded(score))).toBe(quality);
  });
});

describe("session (E4)", () => {
  const five = [mcq("m1", "exports"), mcq("m2", "imports"), mcq("m3", "classes"), mcq("m4", "parameters"), explain("e1")];
  it("passes at exactly 0.7 in strict mode", () => {
    const session = play(five, [1, 0, 1, 1], [0.5]); // m2 is wrong
    const summary = finishSession(session, { mode: "strict", passMark: 0.7 });
    expect(summary.result.score).toBe(0.7);
    expect(summary.result.missedConcepts).toEqual(["imports"]);
    expect(summary.gate).toEqual({ allowed: true, understood: true, reason: "passed" });
  });
  it("fails at 0.68 and lists both missed questions", () => {
    const session = play(five, [1, 0, 1, 1], [0.4]);
    const summary = finishSession(session, { mode: "strict", passMark: 0.7 });
    expect(summary.result.score).toBe(0.68);
    expect(summary.gate.reason).toBe("strict-below");
    expect(summary.missed.map((q) => q.id)).toEqual(["m2", "e1"]);
  });
  it("walks through the questions in order", () => {
    let session = startSession(five);
    expect(currentQuestion(session)?.id).toBe("m1");
    session = answerChoice(session, 1).session;
    expect(currentQuestion(session)?.id).toBe("m2");
    expect(isComplete(session)).toBe(false);
  });
  it("reports whether a choice was right", () => {
    const result = answerChoice(startSession([mcq("m1")]), 0);
    expect(result.correct).toBe(false);
    expect(result.correctIndex).toBe(1);
  });
  it("throws RangeError for programming errors", () => {
    expect(() => startSession([])).toThrow(RangeError);
    expect(() => startSession(Array.from({ length: 11 }, (_u, i) => mcq(`q${i}`)))).toThrow(RangeError);
    expect(() => startSession([mcq("a"), mcq("a")])).toThrow(RangeError);
    expect(() => startSession([{ ...mcq("a"), choices: ["only"] } as QuizItem])).toThrow(RangeError);
    const session = startSession([mcq("a"), explain("b")]);
    expect(() => answerGraded(session, 0.5, false)).toThrow(RangeError); // current is a choice question
    expect(() => answerChoice(session, 3)).toThrow(RangeError);
    expect(() => answerChoice(session, -1)).toThrow(RangeError);
    const next = answerChoice(session, 0).session;
    expect(() => answerChoice(next, 0)).toThrow(RangeError); // current is explain
    expect(() => answerGraded(next, 1.5, false)).toThrow(RangeError);
    expect(() => answerGraded(next, Number.NaN, false)).toThrow(RangeError);
    expect(() => finishSession(next, { mode: "soft", passMark: 0.7 })).toThrow(RangeError);
    const done = answerGraded(next, 1, false);
    expect(() => answerChoice(done, 0)).toThrow(RangeError);
    expect(() => answerGraded(done, 1, false)).toThrow(RangeError);
  });
});

describe("reorderChoices (E9)", () => {
  const item = { ...mcq("m1"), choices: ["a", "b", "c", "d"], answerIndex: 2 } as QuizItem;
  it("returns the same item for attempt 0 and for explain questions", () => {
    expect(reorderChoices(item, 0)).toBe(item);
    const e = explain("e1");
    expect(reorderChoices(e, 5)).toBe(e);
  });
  it("keeps the correct text at the new answerIndex and changes the order for some attempt", () => {
    const orders = new Set<string>();
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const out = reorderChoices(item, attempt);
      if (out.kind === "explain") throw new Error("unexpected");
      expect(out.choices[out.answerIndex]).toBe("c");
      orders.add(out.choices.join(""));
    }
    expect([...orders].some((order) => order !== "abcd")).toBe(true);
  });
  it("rejects a bad attempt", () => {
    expect(() => reorderChoices(item, -1)).toThrow(RangeError);
    expect(() => reorderChoices(item, 1.5)).toThrow(RangeError);
  });
});

describe("formatQuizResult (E10)", () => {
  const base = (): { session: QuizSession } => ({ session: play([mcq("m1", "exports"), mcq("m2", "imports"), mcq("m3", "classes"), mcq("m4", "parameters"), mcq("m5", "classes")], [0, 0, 1, 1, 1], []) });
  it("prints the strict-below result with new cards", () => {
    const summary = finishSession(base().session, { mode: "strict", passMark: 0.7 });
    expect(summary.result.score).toBe(0.6);
    expect(formatQuizResult(summary, { added: 2, notAdded: 0, firstReview: "2026-12-01" })).toEqual([
      "Score: 60% (pass mark 70%).",
      "Not passed. Run seance quiz again to retake it (choices reshuffled).",
      "Missed: exports, imports. 2 new review cards, first review 2026-12-01.",
    ]);
  });
  it("covers the other gate lines, existing cards and a full state", () => {
    const soft = finishSession(base().session, { mode: "soft", passMark: 0.7 });
    expect(formatQuizResult(soft, { added: 0, notAdded: 0 })).toEqual([
      "Score: 60% (pass mark 70%).",
      "Allowed, but not understood yet. Run seance review when cards are due.",
      "Missed: exports, imports. Existing review cards updated.",
    ]);
    const off = finishSession(base().session, { mode: "off", passMark: 0.7 });
    expect(formatQuizResult(off, { added: 1, notAdded: 1, firstReview: "2026-12-01" }).slice(1)).toEqual([
      "Gate is off.",
      "Missed: exports, imports. 1 new review card, first review 2026-12-01.",
      "1 missed question not saved as cards (state file full)",
    ]);
    const perfect = finishSession(play([mcq("m1")], [1], []), { mode: "strict", passMark: 0.7 });
    expect(formatQuizResult(perfect, { added: 0, notAdded: 0 })).toEqual(["Score: 100% (pass mark 70%).", "Passed."]);
  });
});

describe("P2 reorderChoices properties", () => {
  it("keeps the same choices, the correct text and the card key", () => {
    fc.assert(
      fc.property(arbItem, fc.integer({ min: 0, max: 1000 }), (item, attempt) => {
        const out = reorderChoices(item, attempt);
        expect(reorderChoices(item, attempt)).toEqual(out);
        expect(QuizItemSchema.safeParse(out).success).toBe(true);
        expect(cardKey(out)).toBe(cardKey(item));
        if (item.kind === "explain") {
          expect(out).toBe(item);
        } else if (out.kind !== "explain") {
          expect([...out.choices].sort()).toEqual([...item.choices].sort());
          expect(out.choices[out.answerIndex]).toBe(item.choices[item.answerIndex]);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("P3 qualityFor properties", () => {
  it("is an integer 0..5, never falls when the score rises, and is below 3 exactly for a miss", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, b) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        const q1 = qualityFor({ questionId: "q", kind: "graded", score: low, rough: false });
        const q2 = qualityFor({ questionId: "q", kind: "graded", score: high, rough: false });
        expect(Number.isInteger(q1) && q1 >= 0 && q1 <= 5).toBe(true);
        expect(q1).toBeLessThanOrEqual(q2);
        expect(q1 < 3).toBe(low < EXPLAIN_MISS_BELOW);
      }),
      { numRuns: 100 },
    );
  });
  it("matches the scoring rule for choice answers", () => {
    fc.assert(
      fc.property(fc.boolean(), (correct) => {
        const quality = qualityFor({ questionId: "q", kind: "choice", choiceIndex: 0, correct });
        expect(quality < 3).toBe(!correct);
      }),
      { numRuns: 100 },
    );
  });
});

describe("P4 session properties", () => {
  it("completes after n answers and scores like scoreQuiz", () => {
    fc.assert(
      fc.property(arbQuizWithOutcomes, fc.constantFrom<"off" | "soft" | "strict">("off", "soft", "strict"), ({ questions, outcomes }, mode) => {
        let session = startSession(questions);
        for (const outcome of outcomes) {
          expect(isComplete(session)).toBe(false);
          session =
            outcome.kind === "choice" ? answerChoice(session, outcome.choiceIndex).session : answerGraded(session, outcome.score, outcome.rough);
        }
        expect(isComplete(session)).toBe(true);
        expect(() => answerChoice(session, 0)).toThrow(RangeError);
        const summary = finishSession(session, { mode, passMark: 0.7 });
        const direct = scoreQuiz(
          [...questions],
          outcomes.map((o) => (o.kind === "choice" ? { questionId: o.questionId, kind: "choice" as const, choiceIndex: o.choiceIndex } : { questionId: o.questionId, kind: "graded" as const, score: o.score })),
        );
        expect(summary.result).toEqual(direct);
        expect(summary.result.score).toBeGreaterThanOrEqual(0);
        expect(summary.result.score).toBeLessThanOrEqual(1);
        expect(summary.missed.map((q) => q.concept)).toEqual(expect.arrayContaining(summary.result.missedConcepts));
        if (mode === "strict" && summary.result.score < 0.7) expect(summary.gate.allowed).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
  it("rejects a wrong answer kind", () => {
    fc.assert(
      fc.property(arbQuiz, (questions) => {
        const session = startSession(questions);
        const first = questions[0];
        if (first?.kind === "explain") expect(() => answerChoice(session, 0)).toThrow(RangeError);
        else expect(() => answerGraded(session, 1, false)).toThrow(RangeError);
      }),
      { numRuns: 100 },
    );
  });
});
