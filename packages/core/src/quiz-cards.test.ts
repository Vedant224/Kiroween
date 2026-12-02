// Tests for cards and state updates: examples E5-E8, E11 (files part), E12, the size limits and properties P5-P9.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { QuizItemSchema, type QuizItem } from "./ai-schemas.js";
import {
  MAX_QUIZ_FILES,
  QuizProgressSchema,
  ReviewCardSchema,
  applyQuizResult,
  applyReviewResult,
  cardKey,
  dueCards,
  nextDueDate,
  pickQuizFiles,
  promptKey,
  quizSeed,
  readProgress,
  type QuizRecord,
  type ReviewCard,
} from "./quiz-cards.js";
import { answerChoice, answerGraded, finishSession, qualityFor, startSession, type AnswerOutcome, type QuizSession } from "./quiz-session.js";
import { SeanceStateSchema, STATE_LIMITS, emptyState, serializeState, type SeanceState } from "./seance-state.js";
import { nextReview, type Card } from "./sm2.js";
import { fnv1a32 } from "./structural-questions.js";
import { isExcludedPath } from "./sync-changes.js";
import { arbDate, arbOutcomeFor, arbQuiz, arbQuizAgainstState, arbState } from "./test-support/arb-quiz.js";

const TODAY = "2026-11-30";
const AT = "2026-11-30T10:00:00.000Z";

function mcq(id: string, concept: QuizItem["concept"], prompt = `Prompt ${id}?`): QuizItem {
  return { id, concept, kind: "mcq", prompt, source: { path: "src/a.ts", line: 1 }, origin: "structural", choices: ["a", "b", "c"], answerIndex: 1 };
}
function explain(id: string): QuizItem {
  return { id, concept: "data-flow", kind: "explain", prompt: `Explain ${id}.`, source: { path: "src/a.ts" }, origin: "ai", rubric: { keyPoints: ["reads the input", "returns a value"] } };
}

/** Answers the questions in order: `picks` for choice questions (1 is correct for `mcq`), `scores` for explain questions. */
function answerAll(questions: QuizItem[], picks: number[], scores: number[] = []): QuizSession {
  let session = startSession(questions);
  let p = 0;
  let s = 0;
  for (const question of questions) {
    session = question.kind === "explain" ? answerGraded(session, scores[s++] ?? 0, false) : answerChoice(session, picks[p++] ?? 1).session;
  }
  return session;
}
function recordFor(session: QuizSession, quizId: string | null = null): QuizRecord {
  return { quizId, summary: finishSession(session, { mode: "strict", passMark: 0.7 }), session, today: TODAY, at: AT, source: "offline" };
}

describe("cardKey (E8, P5)", () => {
  it("hashes path, kind, prompt and the correct answer text, not the id", () => {
    const item: QuizItem = { ...mcq("ai:mcq:0", "imports", "P"), source: { path: "src/app.ts" } }; // the correct answer is "b"
    const expected = `imports:${fnv1a32("src/app.ts\nmcq\nP\nb").toString(16).padStart(8, "0")}`;
    expect(cardKey(item)).toBe(expected);
    expect(cardKey({ ...item, id: "import-from:x" })).toBe(expected);
  });
  // Changed Dec 2 after review: the same prompt in the same file with another correct answer was one card.
  it("differs for the same prompt with another correct answer, and keeps the key of an explain question", () => {
    const item: QuizItem = { ...mcq("q", "imports", "P"), source: { path: "src/app.ts" } };
    expect(cardKey({ ...item, answerIndex: 2 } as QuizItem)).not.toBe(cardKey(item));
    expect(cardKey({ ...item, choices: ["a", "x", "c"] } as QuizItem)).not.toBe(cardKey(item));
    const explainQuestion: QuizItem = { ...explain("e1"), source: { path: "src/app.ts" } };
    expect(cardKey(explainQuestion)).toBe(`data-flow:${fnv1a32(`src/app.ts\nexplain\n${explainQuestion.prompt}`).toString(16).padStart(8, "0")}`);
  });
  it("is deterministic, short and independent of the choice order", () => {
    fc.assert(
      fc.property(arbQuiz, (questions) => {
        for (const item of questions) {
          const key = cardKey(item);
          expect(cardKey(item)).toBe(key);
          expect(key).toMatch(/^[a-z-]+:[0-9a-f]{8}$/);
          expect(key.startsWith(`${item.concept}:`)).toBe(true);
          expect(key.length).toBeLessThanOrEqual(STATE_LIMITS.maxCardKeyChars);
          expect(cardKey({ ...item, id: "other" })).toBe(key);
          if (item.kind !== "explain") {
            // The same choices in another order, with the answer index moved along, are the same question.
            const reversed = { ...item, choices: [...item.choices].reverse(), answerIndex: item.choices.length - 1 - item.answerIndex };
            expect(cardKey(reversed)).toBe(key);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("applyQuizResult (E5)", () => {
  const q1 = mcq("q1", "exports");
  const q2 = mcq("q2", "imports");
  it("adds a card for a missed question only", () => {
    const result = applyQuizResult(emptyState(), recordFor(answerAll([q1, q2], [0, 1])));
    expect(result.added).toEqual([cardKey(q1)]);
    expect(result.updated).toEqual([]);
    expect(result.notAdded).toBe(0);
    expect(Object.keys(result.state.cards)).toEqual([cardKey(q1)]);
    expect(result.state.cards[cardKey(q1)]).toEqual({ ease: 1.96, interval: 1, repetitions: 0, dueAt: "2026-12-01", concept: "exports", question: q1, addedAt: TODAY, reviews: 0 });
  });
  it("rates a badly explained question from its score", () => {
    const e = explain("e1");
    const result = applyQuizResult(emptyState(), recordFor(answerAll([e], [], [0.3])));
    expect(result.state.cards[cardKey(e)]).toMatchObject({ ease: 2.18, interval: 1, repetitions: 0, dueAt: "2026-12-01" });
  });
  it("updates an existing card, keeping its stored question and extra keys", () => {
    const first = applyQuizResult(emptyState(), recordFor(answerAll([q1], [0]))).state;
    const withExtra: SeanceState = { ...first, cards: { ...first.cards, [cardKey(q1)]: { ...(first.cards[cardKey(q1)] as Card), note: "keep" } as Card } };
    const again = applyQuizResult(withExtra, { ...recordFor(answerAll([q1], [1])), today: "2026-12-01" });
    expect(again.updated).toEqual([cardKey(q1)]);
    expect(again.added).toEqual([]);
    expect(again.state.cards[cardKey(q1)]).toMatchObject({ reviews: 1, repetitions: 1, interval: 1, dueAt: "2026-12-02", note: "keep", question: q1 });
  });
  it("counts a repeated key once and leaves an invalid existing card alone", () => {
    const twin = { ...q1, id: "q1b" };
    expect(applyQuizResult(emptyState(), recordFor(answerAll([q1, twin], [0, 0]))).added).toEqual([cardKey(q1)]);
    const broken: SeanceState = { ...emptyState(), cards: { [cardKey(q1)]: { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" } } };
    const result = applyQuizResult(broken, recordFor(answerAll([q1], [0])));
    expect(result.state.cards).toEqual(broken.cards);
    expect(result.added).toEqual([]);
    expect(result.updated).toEqual([]);
  });
  // Changed Dec 2 after manual test: the same question could come back as a second card (another path, line or whitespace gave another key).
  it("never adds a second card for a question with the same concept and prompt (whitespace ignored)", () => {
    const first = applyQuizResult(emptyState(), recordFor(answerAll([q1], [0]))).state;
    const sameText = { ...q1, id: "other-id", prompt: "  Prompt   q1?\n", source: { path: "src/b.ts", line: 9 }, choices: ["c", "b", "a"], answerIndex: 1 } as QuizItem;
    expect(cardKey(sameText)).not.toBe(cardKey(q1)); // a different key, so only the prompt rule can catch it
    const again = applyQuizResult(first, { ...recordFor(answerAll([sameText], [0])), today: "2026-12-01" });
    expect(Object.keys(again.state.cards)).toEqual([cardKey(q1)]);
    expect(again.added).toEqual([]);
    expect(again.updated).toEqual([cardKey(q1)]); // the existing card moves on instead
    expect(again.state.cards[cardKey(q1)]).toMatchObject({ reviews: 1, question: q1 });
  });
  // Changed Dec 2 after review: the answer text is part of the key, so the same prompt with another answer is another card.
  it("adds a second card for the same concept and prompt when the correct answer differs", () => {
    const first = applyQuizResult(emptyState(), recordFor(answerAll([q1], [0]))).state;
    const otherAnswer = { ...q1, id: "q1b", choices: ["a", "b", "c"], answerIndex: 2 } as QuizItem;
    expect(promptKey(otherAnswer)).not.toBe(promptKey(q1));
    expect(cardKey(otherAnswer)).not.toBe(cardKey(q1));
    const again = applyQuizResult(first, recordFor(answerAll([otherAnswer], [0])));
    expect(again.added).toEqual([cardKey(otherAnswer)]);
    expect(Object.keys(again.state.cards).sort()).toEqual([cardKey(q1), cardKey(otherAnswer)].sort());
    // Two such questions in one quiz make two cards.
    const both = applyQuizResult(emptyState(), recordFor(answerAll([q1, otherAnswer], [0, 0])));
    expect(both.added).toHaveLength(2);
    // The same answer text in another choice order is still the same card.
    const shuffled = { ...q1, id: "q1c", choices: ["c", "b", "a"], answerIndex: 1 } as QuizItem;
    expect(promptKey(shuffled)).toBe(promptKey(q1));
  });
  it("adds a card for the same prompt under another concept, and only one for two such questions in one quiz", () => {
    const first = applyQuizResult(emptyState(), recordFor(answerAll([q1], [0]))).state;
    const otherConcept = { ...q1, concept: "imports" as const };
    expect(applyQuizResult(first, recordFor(answerAll([otherConcept], [0]))).added).toEqual([cardKey(otherConcept)]);
    const twinA = { ...q2, prompt: "Same text?" };
    const twinB = { ...q2, id: "q2b", prompt: "Same  text?", source: { path: "src/c.ts", line: 2 } };
    const result = applyQuizResult(emptyState(), recordFor(answerAll([twinA, twinB], [0, 0])));
    expect(result.added).toHaveLength(1);
    expect(Object.keys(result.state.cards)).toHaveLength(1);
  });
  it("records progress in the pending quiz only when its id matches", () => {
    const pending = { id: "sync-0123abcd", createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: false, files: ["src/a.ts"], questions: [], extra: 1 };
    const state: SeanceState = { ...emptyState(), pendingQuiz: pending };
    const hit = applyQuizResult(state, recordFor(answerAll([q1], [1]), "sync-0123abcd"));
    expect(hit.state.pendingQuiz).toMatchObject({ attempts: 1, extra: 1, lastResult: { at: AT, score: 1, understood: true, source: "offline" } });
    const miss = applyQuizResult(state, recordFor(answerAll([q1], [1]), "sync-ffffffff"));
    expect(miss.state.pendingQuiz).toEqual(pending);
    const twice = applyQuizResult(hit.state, recordFor(answerAll([q1], [1]), "sync-0123abcd"));
    expect(readProgress(twice.state.pendingQuiz).attempts).toBe(2);
  });
  it("adds no card when the state already has 200", () => {
    const cards: Record<string, Card> = {};
    for (let i = 0; i < STATE_LIMITS.maxCards; i += 1) cards[`plain:${i}`] = { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" };
    const result = applyQuizResult({ ...emptyState(), cards }, recordFor(answerAll([q1], [0])));
    expect(result.added).toEqual([]);
    expect(result.notAdded).toBe(1);
    expect(Object.keys(result.state.cards)).toHaveLength(200);
  });
  it("adds no card when the state file would pass 256 KB", () => {
    const filler: SeanceState = { ...emptyState(), filler: "x".repeat(STATE_LIMITS.maxBytes - 100) };
    const result = applyQuizResult(filler, recordFor(answerAll([q1], [0])));
    expect(result.added).toEqual([]);
    expect(result.notAdded).toBe(1);
    expect(new TextEncoder().encode(serializeState(result.state)).length).toBeLessThanOrEqual(STATE_LIMITS.maxBytes);
  });
  it("does not change its input and refuses an incomplete session", () => {
    const state = emptyState();
    applyQuizResult(state, recordFor(answerAll([q1], [0])));
    expect(state).toEqual(emptyState());
    const unfinished = { ...recordFor(answerAll([q1], [0])), session: startSession([q1]) };
    expect(() => applyQuizResult(state, unfinished)).toThrow(RangeError);
  });
});

describe("applyReviewResult (E6)", () => {
  const q1 = mcq("q1", "exports");
  const key = cardKey(q1);
  const start = applyQuizResult(emptyState(), recordFor(answerAll([q1], [0]))).state;
  const right: AnswerOutcome = { questionId: "q1", kind: "choice", choiceIndex: 1, correct: true };
  const wrong: AnswerOutcome = { questionId: "q1", kind: "choice", choiceIndex: 0, correct: false };
  it("walks a card through three reviews", () => {
    const one = applyReviewResult(start, [{ key, outcome: right }], "2026-12-01");
    expect(one.cards[key]).toMatchObject({ ease: 1.96, interval: 1, repetitions: 1, dueAt: "2026-12-02", reviews: 1 });
    const two = applyReviewResult(one, [{ key, outcome: right }], "2026-12-02");
    expect(two.cards[key]).toMatchObject({ interval: 6, repetitions: 2, dueAt: "2026-12-08", reviews: 2 });
    const three = applyReviewResult(two, [{ key, outcome: wrong }], "2026-12-08");
    expect(three.cards[key]).toMatchObject({ ease: 1.42, interval: 1, repetitions: 0, dueAt: "2026-12-09", reviews: 3, concept: "exports", question: q1 });
  });
  it("ignores unknown or invalid keys", () => {
    const state: SeanceState = { ...start, cards: { ...start.cards, plain: { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" } } };
    const out = applyReviewResult(state, [{ key: "missing:00000000", outcome: right }, { key: "plain", outcome: right }], "2026-12-01");
    expect(out.cards).toEqual(state.cards);
  });
});

describe("dueCards and nextDueDate (E7)", () => {
  const make = (concept: QuizItem["concept"], dueAt: string, prompt: string): ReviewCard => ({
    ease: 2.5,
    interval: 1,
    repetitions: 1,
    dueAt,
    concept,
    question: mcq("x", concept, prompt),
    addedAt: "2026-11-01",
    reviews: 0,
  });
  const cards: Record<string, Card> = {
    "b:1": make("exports", "2026-11-29", "p1"),
    "a:1": make("imports", "2026-11-30", "p2"),
    "c:1": make("classes", "2026-12-01", "p3"),
    plain: { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-11-01" },
  };
  it("returns due valid cards oldest first and counts invalid ones", () => {
    const { due, invalid } = dueCards(cards, TODAY);
    expect(due.map((entry) => entry.key)).toEqual(["b:1", "a:1"]);
    expect(invalid).toBe(1);
    expect(dueCards(cards, TODAY, 1).due.map((entry) => entry.key)).toEqual(["b:1"]);
  });
  it("finds the earliest due date of a valid card", () => {
    expect(nextDueDate(cards)).toBe("2026-11-29");
    expect(nextDueDate({})).toBeUndefined();
  });
});

describe("schemas (E12)", () => {
  it("rejects negative attempts and falls back to zero", () => {
    expect(QuizProgressSchema.safeParse({ attempts: -1 }).success).toBe(false);
    const pending = { id: "sync-00000000", createdAt: AT, commit: null, uncommitted: false, files: [], questions: [], attempts: -1 };
    expect(readProgress(pending)).toEqual({ attempts: 0 });
    expect(readProgress(undefined)).toEqual({ attempts: 0 });
  });
  it("rejects a card whose answerIndex is outside its choices", () => {
    const card = { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01", concept: "exports", question: { ...mcq("q", "exports"), answerIndex: 7 }, addedAt: TODAY, reviews: 0 };
    expect(ReviewCardSchema.safeParse(card).success).toBe(false);
    expect(ReviewCardSchema.safeParse({ ...card, question: mcq("q", "exports") }).success).toBe(true);
    expect(ReviewCardSchema.safeParse({ ...card, question: mcq("q", "exports"), dueAt: "2026-02-30" }).success).toBe(false);
  });
  it("reads progress fields and keeps unknown keys", () => {
    const lastResult = { at: AT, score: 0.6, understood: false, source: "structural" };
    const pending = { id: "sync-00000000", createdAt: AT, commit: null, uncommitted: false, files: [], questions: [], attempts: 3, lastResult };
    expect(readProgress(pending)).toEqual({ attempts: 3, lastResult });
  });
});

describe("quizSeed and pickQuizFiles (E11)", () => {
  it("takes the seed from the pending id or the paths", () => {
    const pending = { id: "sync-0000ff10", createdAt: AT, commit: null, uncommitted: false, files: [], questions: [] };
    expect(quizSeed(pending, ["a.ts"])).toBe(0xff10);
    expect(quizSeed(undefined, ["a.ts", "b.ts"])).toBe(fnv1a32("a.ts\nb.ts"));
  });
  it("keeps sorted unique JS and TS paths", () => {
    expect(pickQuizFiles(["b.ts", "a.md", "PROJECT.md", ".seance/x.js", "a.TSX", "b.ts"])).toEqual(["a.TSX", "b.ts"]);
    expect(pickQuizFiles([".ts", "dir.ts/readme", "x.test.mts"])).toEqual(["x.test.mts"]);
    // changed after review: Seance's own hook script and dependency folders are never quizzed
    expect(pickQuizFiles([".kiro/seance/dependency-guard.mjs", "node_modules/a/index.js", "packages/x/node_modules/y.ts", "src/a.ts"])).toEqual(["src/a.ts"]);
  });
  it("P9: returns a sorted unique allowed subset of at most 50", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.string({ maxLength: 12 }), fc.stringMatching(/^[a-z]{1,4}(\/[a-z]{1,4})?\.(ts|tsx|js|md|json|MTS)$/)), { maxLength: 120 }), (paths) => {
        const picked = pickQuizFiles(paths);
        expect(picked.length).toBeLessThanOrEqual(MAX_QUIZ_FILES);
        expect(new Set(picked).size).toBe(picked.length);
        expect([...picked].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(picked);
        for (const path of picked) {
          expect(paths).toContain(path);
          expect(isExcludedPath(path)).toBe(false);
          expect(path).toMatch(/\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/i);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("P6 applyQuizResult properties", () => {
  it("keeps the state valid and untouched where it should", () => {
    // Some questions hit existing cards (valid and invalid ones); the counters below prove those branches ran.
    const hits = { validHigh: 0, validLow: 0, invalid: 0 };
    const arbRun = arbQuizAgainstState.chain(({ state, questions, today }) =>
      fc.tuple(...questions.map(arbOutcomeFor)).map((outcomes) => ({ state, questions, outcomes, today })),
    );
    fc.assert(
      fc.property(arbRun, ({ state, questions, outcomes, today }) => {
        let session = startSession(questions);
        for (const outcome of outcomes) session = outcome.kind === "choice" ? answerChoice(session, outcome.choiceIndex).session : answerGraded(session, outcome.score, outcome.rough);
        const quizId = state.pendingQuiz?.id ?? null;
        const before = structuredClone(state);
        const result = applyQuizResult(state, { quizId, summary: finishSession(session, { mode: "soft", passMark: 0.7 }), session, today, at: AT, source: "structural" });
        expect(state).toEqual(before);
        const next = result.state;
        expect(SeanceStateSchema.safeParse(next).success).toBe(true);
        expect(Object.keys(next.cards).length).toBeLessThanOrEqual(STATE_LIMITS.maxCards);
        if (new TextEncoder().encode(serializeState(state)).length <= STATE_LIMITS.maxBytes) {
          expect(new TextEncoder().encode(serializeState(next)).length).toBeLessThanOrEqual(STATE_LIMITS.maxBytes);
        }
        expect(next.lastSync).toEqual(state.lastSync);
        for (const key of Object.keys(state)) if (key !== "cards" && key !== "pendingQuiz") expect(next[key]).toEqual(state[key]);
        const keys = new Set(questions.map(cardKey));
        for (const [key, card] of Object.entries(state.cards)) if (!keys.has(key)) expect(next.cards[key]).toEqual(card);
        questions.forEach((item, index) => {
          const quality = qualityFor(outcomes[index] as AnswerOutcome);
          const key = cardKey(item);
          if (quality < 3 && !Object.hasOwn(state.cards, key) && questions.findIndex((other) => cardKey(other) === key) === index) {
            expect(result.added.includes(key) || result.notAdded > 0).toBe(true);
          }
          if (quality >= 3 && !Object.hasOwn(state.cards, key)) expect(result.added).not.toContain(key);
          if (!Object.hasOwn(state.cards, key)) return;
          const old = state.cards[key];
          const parsed = ReviewCardSchema.safeParse(old);
          if (parsed.success) {
            // An existing valid card is moved on by the answer (also when it was right) and is never added again.
            const card = parsed.data as ReviewCard;
            expect(result.updated).toContain(key);
            expect(result.added).not.toContain(key);
            expect(next.cards[key]).toEqual({ ...card, ...nextReview(card, quality, today), reviews: card.reviews + 1 });
            hits[quality >= 3 ? "validHigh" : "validLow"] += 1;
          } else {
            // An invalid existing card is left alone.
            expect(next.cards[key]).toEqual(old);
            expect(result.updated).not.toContain(key);
            expect(result.added).not.toContain(key);
            hits.invalid += 1;
          }
        });
        if (state.pendingQuiz !== undefined) {
          expect(readProgress(next.pendingQuiz).attempts).toBe(readProgress(state.pendingQuiz).attempts + 1);
        }
      }),
      { numRuns: 100 },
    );
    expect(hits.validHigh).toBeGreaterThan(0);
    expect(hits.validLow).toBeGreaterThan(0);
    expect(hits.invalid).toBeGreaterThan(0);
  });
  it("leaves a pending quiz alone when the id does not match", () => {
    fc.assert(
      fc.property(arbState, (state) => {
        const q = mcq("q", "exports");
        const session = answerAll([q], [1]);
        const result = applyQuizResult(state, { ...recordFor(session), quizId: "sync-ffffffff" });
        expect(result.state.pendingQuiz).toEqual(state.pendingQuiz);
      }),
      { numRuns: 100 },
    );
  });
});

describe("P7 dueCards properties", () => {
  it("returns sorted valid due cards and counts the rest", () => {
    fc.assert(
      fc.property(arbState, arbDate, fc.integer({ min: 0, max: 25 }), (state, today, limit) => {
        const { due, invalid } = dueCards(state.cards, today, limit);
        const all = Object.entries(state.cards);
        const valid = all.filter(([, card]) => ReviewCardSchema.safeParse(card).success);
        const validDue = valid.filter(([, card]) => card.dueAt <= today);
        expect(due.length).toBe(Math.min(limit, validDue.length));
        expect(invalid).toBe(all.length - valid.length);
        for (const entry of due) {
          expect(entry.card.dueAt <= today).toBe(true);
          expect(ReviewCardSchema.safeParse(entry.card).success).toBe(true);
        }
        for (let i = 1; i < due.length; i += 1) {
          const a = due[i - 1];
          const b = due[i];
          if (a === undefined || b === undefined) continue;
          expect(a.card.dueAt < b.card.dueAt || (a.card.dueAt === b.card.dueAt && a.key < b.key)).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("P8 applyReviewResult properties", () => {
  it("changes only reviewed valid cards, each by nextReview", () => {
    fc.assert(
      fc.property(arbState, arbDate, fc.array(fc.nat(40), { maxLength: 6 }), fc.boolean(), (state, today, picks, ok) => {
        const keys = Object.keys(state.cards);
        const reviewed = [...new Set(picks.map((n) => keys[n % Math.max(1, keys.length)]).filter((key): key is string => key !== undefined))];
        const outcome: AnswerOutcome = { questionId: "q", kind: "choice", choiceIndex: 0, correct: ok };
        const reviews = [...reviewed, "unknown:00000000"].map((key) => ({ key, outcome }));
        const out = applyReviewResult(state, reviews, today);
        expect(SeanceStateSchema.safeParse(out).success).toBe(true);
        expect(Object.keys(out.cards).sort()).toEqual([...keys].sort());
        for (const key of keys) {
          const old = state.cards[key] as Card;
          const parsed = ReviewCardSchema.safeParse(old);
          if (!reviewed.includes(key) || !parsed.success) {
            expect(out.cards[key]).toEqual(old);
          } else {
            expect(out.cards[key]).toEqual({ ...old, ...nextReview(old, qualityFor(outcome), today), reviews: parsed.data.reviews + 1 });
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("generated questions", () => {
  it("are valid quiz items", () => {
    fc.assert(
      fc.property(arbQuiz, (questions) => {
        for (const item of questions) expect(QuizItemSchema.safeParse(item).success).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
