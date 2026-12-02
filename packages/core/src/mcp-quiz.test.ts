// Tests for mcp-quiz.ts: examples from the design plus properties M1 (no early answers), M2 (rejected call changes nothing),
// M3 (N answers finish the quiz like the CLI loop) and M4 (store limits).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { QuizItem } from "./ai-schemas.js";
import { MCP_LIMITS, mcpError } from "./mcp-tools.js";
import { emptyStore, findQuiz, openQuiz, pruneStore, publicQuestion, submitAnswer, type McpQuizStore, type PublicQuestion } from "./mcp-quiz.js";
import { buildStructureMap } from "./structure-map.js";
import { generateStructuralQuestions } from "./structural-questions.js";
import { answerChoice, answerGraded, currentQuestion, finishSession, startSession, type QuizSession } from "./quiz-session.js";
import { toPlainText } from "./terminal-text.js";
import { arbQuiz, arbQuizWithOutcomes } from "./test-support/arb-quiz.js";

const GATE = { mode: "soft", passMark: 0.7 } as const;
const PUBLIC_KEYS = ["choices", "concept", "id", "kind", "number", "path", "prompt", "total"];
const SECRET_KEYS = ["answerIndex", "rubric", "keyPoints", "modelAnswer", "origin", "source"];

function mcq(id: string, answerIndex = 1): QuizItem {
  return { id, concept: "exports", kind: "mcq", prompt: `Question ${id}?`, source: { path: "src/a.ts", line: 1 }, origin: "structural", choices: ["a", "b", "c"], answerIndex };
}
function explain(id: string): QuizItem {
  return {
    id,
    concept: "data-flow",
    kind: "explain",
    prompt: `Explain ${id}.`,
    source: { path: "src/a.ts" },
    origin: "ai",
    rubric: { keyPoints: ["reads the input", "returns a value"], modelAnswer: "It reads and returns." },
  };
}
const quizId = (n: number): string => `mq_${n.toString(16).padStart(16, "0")}`;
function open(store: McpQuizStore, n: number, nowMs: number, questions: QuizItem[]) {
  return openQuiz(store, { id: quizId(n), nowMs, questions, pendingId: "sync-00000001", attempt: 0 });
}

describe("publicQuestion", () => {
  it("has no answerIndex, rubric or source line for a choice item", () => {
    const shown = publicQuestion(mcq("q1", 2), 1, 5);
    expect(shown).toEqual({ id: "q1", number: 1, total: 5, kind: "choice", concept: "exports", path: "src/a.ts", prompt: "Question q1?", choices: [{ number: 1, text: "a" }, { number: 2, text: "b" }, { number: 3, text: "c" }] });
    expect(JSON.stringify(shown)).not.toContain("answerIndex");
  });
  it("shows an explain item without its rubric", () => {
    const shown = publicQuestion(explain("q2"), 2, 5);
    expect(shown.choices).toBeNull();
    expect(shown.kind).toBe("explain");
    expect(JSON.stringify(shown)).not.toMatch(/rubric|keyPoints|modelAnswer|reads the input/);
  });
  it("cleans text and drops an unsafe path", () => {
    const item = { ...mcq("q\x1b[31m3"), prompt: "p\x1b[31mq", source: { path: "../etc/passwd" } } as QuizItem;
    const shown = publicQuestion(item, 1, 1);
    expect(shown.prompt).toBe("pq");
    expect(shown.id).toBe("q1"); // by position, not the cleaned internal id
    expect(shown.path).toBeNull();
  });
  it("has exactly the whitelisted keys (any item)", () => {
    fc.assert(
      fc.property(arbQuiz, (questions) => {
        questions.forEach((item, index) => {
          const shown = publicQuestion(item, index + 1, questions.length);
          expect(Object.keys(shown).sort()).toEqual(PUBLIC_KEYS);
        });
      }),
    );
  });
});

describe("submitAnswer (examples)", () => {
  it("returns wrong-question with the current id", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1"), mcq("q2")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q2", choiceNumber: 1 }, 1)).toEqual({ type: "error", code: "wrong-question", currentId: "q1" });
  });
  it("returns unknown-quiz for an id the store does not have", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1")]);
    expect(submitAnswer(store, { quizId: quizId(2), questionId: "q1", choiceNumber: 1 }, 1)).toEqual({ type: "error", code: "unknown-quiz" });
  });
  it("returns invalid-input for none or more than one of choiceNumber, choiceText and text", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1" }, 1)).toEqual({ type: "error", code: "invalid-input" });
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1, text: "x" }, 1)).toEqual({ type: "error", code: "invalid-input" });
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1, choiceText: "a" }, 1)).toEqual({ type: "error", code: "invalid-input" });
  });
  it("returns bad-answer for the wrong form or an index outside the choices", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1"), explain("q2")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", text: "words" }, 1)).toEqual({ type: "error", code: "bad-answer" });
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 4 }, 1)).toEqual({ type: "error", code: "bad-answer" });
    const second = submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 2 }, 1);
    if (second.type !== "accepted") throw new Error("expected accepted");
    expect(submitAnswer(second.store, { quizId: quizId(1), questionId: "q2", choiceNumber: 1 }, 2)).toEqual({ type: "error", code: "bad-answer" });
    expect(submitAnswer(second.store, { quizId: quizId(1), questionId: "q2", text: "words" }, 2)).toEqual({ type: "error", code: "bad-answer" }); // no grade
  });
  it("reveals the right answer of an accepted choice and moves to the next question", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1", 2), mcq("q2")]);
    const result = submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1 }, 5);
    if (result.type !== "accepted") throw new Error("expected accepted");
    expect(result.reveal).toEqual({ kind: "choice", correct: false, answer: "c" });
    expect(result.next?.id).toBe("q2");
    expect(result.next?.number).toBe(2);
    expect(result.finished).toBeUndefined();
    expect(findQuiz(result.store, quizId(1))?.lastUsedMs).toBe(5);
  });
  it("reveals the rubric of an accepted explain answer", () => {
    const { store } = open(emptyStore(), 1, 0, [explain("q1")]);
    const result = submitAnswer(store, { quizId: quizId(1), questionId: "q1", text: "it reads", grade: { score: 0.5, feedback: "half" } }, 1);
    if (result.type !== "accepted") throw new Error("expected accepted");
    expect(result.reveal).toEqual({ kind: "explain", score: 50, feedback: "half", keyPoints: ["reads the input", "returns a value"], modelAnswer: "It reads and returns." });
    expect(result.finished?.session.outcomes).toEqual([{ questionId: "q1", kind: "graded", score: 0.5, rough: true }]);
  });
  it("rejects a score outside 0..1 as bad-answer", () => {
    const { store } = open(emptyStore(), 1, 0, [explain("q1")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", text: "x", grade: { score: 2, feedback: "" } }, 1)).toEqual({ type: "error", code: "bad-answer" });
  });
  it("finishes after 5 accepted answers", () => {
    const questions = ["q1", "q2", "q3", "q4", "q5"].map((id) => mcq(id));
    let store = open(emptyStore(), 1, 0, questions).store;
    questions.forEach((_item, index) => {
      const result = submitAnswer(store, { quizId: quizId(1), questionId: `q${index + 1}`, choiceNumber: 2 }, index + 1);
      if (result.type !== "accepted") throw new Error("expected accepted");
      expect(result.finished !== undefined).toBe(index === 4);
      store = result.store;
    });
    expect(store.quizzes).toEqual([]);
  });
  it("forgets a quiz idle for 61 minutes", () => {
    const { store } = open(emptyStore(), 1, 0, [mcq("q1")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1 }, 61 * 60_000)).toEqual({ type: "error", code: "unknown-quiz" });
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1 }, 60 * 60_000).type).toBe("accepted");
  });
});

// Changed Dec 2 after manual test: the tutor agent showed choices 1-4 and sent the user's number as a 0-based `choiceIndex`,
// so every answer was recorded one choice too low. The tool now speaks in the numbers the user sees.
describe("choiceNumber and choiceText (changed Dec 2 after manual test)", () => {
  const four = (id: string, answerIndex: number): QuizItem => ({ ...mcq(id, answerIndex), choices: ["alpha", "bravo", "charlie", "delta"] }) as QuizItem;
  const answerWith = (answer: { choiceNumber?: number; choiceText?: string }, answerIndex: number) => {
    const { store } = open(emptyStore(), 1, 0, [four("q1", answerIndex), mcq("q2")]);
    return submitAnswer(store, { quizId: quizId(1), questionId: "q1", ...answer }, 1);
  };

  it("numbers the choices from 1 for the caller", () => {
    expect(publicQuestion(four("q1", 0), 1, 2).choices).toEqual([
      { number: 1, text: "alpha" },
      { number: 2, text: "bravo" },
      { number: 3, text: "charlie" },
      { number: 4, text: "delta" },
    ]);
  });
  it("grades the number the user picked: number 4 of 4 is the 4th choice", () => {
    const right = answerWith({ choiceNumber: 4 }, 3);
    if (right.type !== "accepted") throw new Error("expected accepted");
    expect(right.reveal).toEqual({ kind: "choice", correct: true, answer: "delta" });
    const wrong = answerWith({ choiceNumber: 4 }, 2);
    if (wrong.type !== "accepted") throw new Error("expected accepted");
    expect(wrong.reveal).toMatchObject({ correct: false, answer: "charlie" });
  });
  it("records number N as 0-based index N - 1", () => {
    for (const number of [1, 2, 3, 4]) {
      const result = answerWith({ choiceNumber: number }, 0);
      if (result.type !== "accepted") throw new Error("expected accepted");
      const outcome = findQuiz(result.store, quizId(1))?.session.outcomes[0];
      expect(outcome).toMatchObject({ kind: "choice", choiceIndex: number - 1, correct: number === 1 });
    }
  });
  it("accepts the exact text of a choice", () => {
    const result = answerWith({ choiceText: "delta" }, 3);
    if (result.type !== "accepted") throw new Error("expected accepted");
    expect(result.reveal).toEqual({ kind: "choice", correct: true, answer: "delta" });
    const other = answerWith({ choiceText: "bravo" }, 3);
    if (other.type !== "accepted") throw new Error("expected accepted");
    expect(other.reveal).toMatchObject({ correct: false });
  });
  it("rejects a number outside 1..N, a text that is not a choice and a text that is only close", () => {
    for (const answer of [{ choiceNumber: 0 }, { choiceNumber: 5 }, { choiceNumber: -1 }, { choiceNumber: 1.5 }, { choiceText: "echo" }, { choiceText: "Delta" }, { choiceText: " delta" }, { choiceText: "4" }]) {
      expect(answerWith(answer, 3)).toEqual({ type: "error", code: "bad-answer" });
    }
  });
  it("rejects a choice answer to an explain question and text for a choice question", () => {
    const { store } = open(emptyStore(), 1, 0, [explain("q1")]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1 }, 1)).toEqual({ type: "error", code: "bad-answer" });
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceText: "x" }, 1)).toEqual({ type: "error", code: "bad-answer" });
  });
  it("rejects a repeated choice text as ambiguous", () => {
    const item = { ...mcq("q1", 0), choices: ["same", "same", "other"] } as QuizItem;
    const { store } = open(emptyStore(), 1, 0, [item]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceText: "same" }, 1)).toEqual({ type: "error", code: "bad-answer" });
  });
  it("the old 0-based mistake cannot score a wrong answer as right: a 0 is rejected and a shown number is never shifted", () => {
    // The user sees 1-4 and means number 2 ("bravo", index 1). The right answer is "alpha" (index 0).
    // The old agent sent choiceIndex 2 for "2", which was the 3rd choice. Sending the number now scores the choice the user meant.
    const result = answerWith({ choiceNumber: 2 }, 0);
    if (result.type !== "accepted") throw new Error("expected accepted");
    expect(result.reveal).toMatchObject({ correct: false, answer: "alpha" });
    // The user means number 1 ("alpha", the right answer): a 0 (the old 0-based habit) is not accepted as "alpha".
    expect(answerWith({ choiceNumber: 0 }, 0)).toEqual({ type: "error", code: "bad-answer" });
  });
  it("for every choice list, the number the user sees grades exactly that choice", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 4 }), fc.nat(3), fc.nat(3), (count, rawAnswer, rawPick) => {
        const choices = ["a1", "b2", "c3", "d4"].slice(0, count);
        const answerIndex = rawAnswer % count;
        const pickedNumber = (rawPick % count) + 1; // what the user sees and types
        const item = { ...mcq("q1", answerIndex), choices } as QuizItem;
        const { store } = open(emptyStore(), 1, 0, [item]);
        const byNumber = submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: pickedNumber }, 1);
        const byText = submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceText: choices[pickedNumber - 1] ?? "" }, 1);
        if (byNumber.type !== "accepted" || byText.type !== "accepted") throw new Error("expected accepted");
        const expected = pickedNumber - 1 === answerIndex;
        expect(byNumber.reveal).toMatchObject({ kind: "choice", correct: expected });
        expect(byText.reveal).toEqual(byNumber.reveal);
      }),
    );
  });
});

describe("store", () => {
  it("drops the least recently used session when a fifth starts", () => {
    let store = emptyStore();
    for (let n = 1; n <= 4; n += 1) store = open(store, n, n * 10, [mcq("q1")]).store;
    // touch quiz 1 so quiz 2 is the least recently used
    const touched = submitAnswer(store, { quizId: quizId(1), questionId: "q1", choiceNumber: 1 }, 100);
    expect(touched.type).toBe("accepted"); // single question: finishes and is removed
    store = open(open(store, 5, 101, [mcq("q1"), mcq("q2")]).store, 6, 102, [mcq("q1")]).store;
    expect(store.quizzes.length).toBe(MCP_LIMITS.maxSessions);
    expect(findQuiz(store, quizId(2))).toBeUndefined();
    expect(findQuiz(store, quizId(6))).toBeDefined();
  });
  it("replaces a session with the same id", () => {
    const first = open(emptyStore(), 1, 0, [mcq("q1")]);
    const second = open(first.store, 1, 5, [mcq("q9")]);
    expect(second.store.quizzes.length).toBe(1);
    expect(second.store.quizzes[0]?.session.questions[0]?.id).toBe("q9");
  });
  it("throws RangeError for no questions", () => {
    expect(() => open(emptyStore(), 1, 0, [])).toThrow(RangeError);
  });
});

/** The ops of the random walk. */
type Op =
  | { type: "open"; questions: QuizItem[]; advance: number }
  | { type: "submit"; target: number; useCurrent: boolean; form: "choice" | "text" | "both" | "none"; pick: number; score: number; advance: number };

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ type: fc.constant<"open">("open"), questions: arbQuiz, advance: fc.integer({ min: -5_000, max: 2_400_000 }) }),
  fc.record({
    type: fc.constant<"submit">("submit"),
    target: fc.nat(6),
    useCurrent: fc.boolean(),
    form: fc.constantFrom<"choice" | "text" | "both" | "none">("choice", "choice", "text", "text", "both", "none"),
    pick: fc.integer({ min: 0, max: 5 }),
    score: fc.constantFrom(0, 0.3, 1, 1.5, -1),
    advance: fc.integer({ min: -5_000, max: 2_400_000 }),
  }),
);

describe("random walks: M1, M2, M4", () => {
  it("M1, M2, M4: no early answers, rejected calls change nothing, the store stays within its limits", () => {
    fc.assert(
      fc.property(fc.array(arbOp, { minLength: 1, maxLength: 25 }), (ops) => {
        let store = emptyStore();
        let nowMs = 10_000_000;
        let counter = 0;
        for (const op of ops) {
          nowMs += op.advance;
          if (op.type === "open") {
            counter += 1;
            const opened = openQuiz(store, { id: quizId(counter), nowMs, questions: op.questions, pendingId: null, attempt: 0 });
            expect(Object.keys(opened.first).sort()).toEqual(PUBLIC_KEYS);
            expect(JSON.stringify(opened.first)).not.toMatch(new RegExp(SECRET_KEYS.map((key) => `"${key}"`).join("|")));
            store = opened.store;
          } else {
            const live = pruneStore(store, nowMs).quizzes;
            const quiz = live[op.target % (live.length + 1)]; // sometimes undefined: an unknown quiz
            const current = quiz === undefined ? undefined : currentQuestion(quiz.session);
            const before = structuredClone(store);
            const result = submitAnswer(
              store,
              {
                quizId: quiz?.id ?? quizId(999),
                questionId: op.useCurrent && quiz !== undefined && current !== undefined ? `q${quiz.session.outcomes.length + 1}` : "nope",
                ...(op.form === "choice" || op.form === "both" ? { choiceNumber: op.pick + 1 } : {}),
                ...(op.form === "text" || op.form === "both" ? { text: "an answer" } : {}),
                ...(op.form === "text" ? { grade: { score: op.score, feedback: "fb" } } : {}),
              },
              nowMs,
            );
            expect(store).toEqual(before); // never mutated
            if (result.type === "error") {
              expect(Object.keys(result).every((key) => ["type", "code", "currentId"].includes(key))).toBe(true);
              if (result.code === "wrong-question") expect(result.currentId).toBe(quiz === undefined ? undefined : `q${quiz.session.outcomes.length + 1}`);
            } else {
              if (result.next !== null) {
                expect(Object.keys(result.next).sort()).toEqual(PUBLIC_KEYS);
                expect(JSON.stringify(result.next)).not.toMatch(new RegExp(SECRET_KEYS.map((key) => `"${key}"`).join("|")));
              }
              if (current !== undefined && current.kind !== "explain" && result.reveal.kind === "choice") {
                expect(result.reveal.answer).toBe(toPlainText(current.choices[current.answerIndex] ?? ""));
              }
              if (current !== undefined && current.kind === "explain" && result.reveal.kind === "explain") {
                expect(result.reveal.keyPoints.length).toBe(current.rubric?.keyPoints.length ?? 0);
              }
              store = result.store;
            }
            store = pruneStore(store, nowMs);
          }
          // M4
          expect(store.quizzes.length).toBeLessThanOrEqual(MCP_LIMITS.maxSessions);
          expect(new Set(store.quizzes.map((entry) => entry.id)).size).toBe(store.quizzes.length);
          for (const entry of store.quizzes) expect(nowMs - entry.lastUsedMs).toBeLessThanOrEqual(MCP_LIMITS.sessionIdleMs);
        }
      }),
      { numRuns: 80 },
    );
  });
});

describe("M3: N accepted answers finish the quiz like the CLI loop", () => {
  it("finishes once, with the outcomes of answerChoice / answerGraded", () => {
    fc.assert(
      fc.property(arbQuizWithOutcomes, ({ questions, outcomes }) => {
        let store = open(emptyStore(), 1, 0, questions).store;
        let folded: QuizSession = startSession(questions);
        let finishedCount = 0;
        let finished: ReturnType<typeof findQuiz>;
        questions.forEach((_item, index) => {
          const outcome = outcomes[index];
          if (outcome === undefined) throw new Error("missing outcome");
          const input =
            outcome.kind === "choice"
              ? { quizId: quizId(1), questionId: `q${index + 1}`, choiceNumber: outcome.choiceIndex + 1 }
              : { quizId: quizId(1), questionId: `q${index + 1}`, text: "words", grade: { score: outcome.score, feedback: "f" } };
          const result = submitAnswer(store, input, index + 1);
          if (result.type !== "accepted") throw new Error(`rejected at ${index}`);
          folded = outcome.kind === "choice" ? answerChoice(folded, outcome.choiceIndex).session : answerGraded(folded, outcome.score, true);
          if (result.finished !== undefined) {
            finishedCount += 1;
            finished = result.finished;
            expect(index).toBe(questions.length - 1);
          } else {
            expect(result.next?.number).toBe(index + 2);
          }
          store = result.store;
        });
        expect(finishedCount).toBe(1);
        expect(finished?.session.outcomes).toEqual(folded.outcomes);
        expect(finishSession(finished?.session as QuizSession, GATE)).toEqual(finishSession(folded, GATE));
        expect(store.quizzes).toEqual([]);
      }),
      { numRuns: 80 },
    );
  });
});

// ---- changed after review: the shown question id is opaque, so it cannot leak the correct choice ----

/** The correct choice text of a choice question, or the model answer of an explain question. */
function secretOf(item: QuizItem): string {
  return item.kind === "explain" ? (item.rubric?.modelAnswer ?? "") : (item.choices[item.answerIndex] ?? "");
}

/** Every string a caller sees for a question except its choice list (the correct choice is in that list by design). */
function nonChoiceStrings(shown: PublicQuestion): string[] {
  return [shown.id, shown.kind, shown.concept, shown.path ?? "", shown.prompt];
}

/** Fails when a string equals or contains the question's internal id or (when the prompt lacks it) the correct choice text. */
function expectNoLeak(strings: readonly string[], item: QuizItem, prompt: string): void {
  const secret = secretOf(item);
  for (const text of strings) {
    expect(text).not.toContain(item.id);
    if (secret !== "" && !prompt.includes(secret)) expect(text).not.toContain(secret);
  }
}

const ASYNC_SOURCE = [
  "export async function fetchReport(id: string): Promise<string> { return id; }",
  "export async function syncAll(): Promise<void> {}",
  "export function formatName(name: string): string { return name; }",
  "export function parseId(raw: string): number { return Number(raw); }",
  "export function titleCase(text: string): string { return text; }",
].join("\n");

describe("opaque question ids (changed after review)", () => {
  it("shows q<position> and leaks neither the id nor the correct choice of an async-pick question", () => {
    const map = buildStructureMap([{ path: "src/jobs.ts", content: ASYNC_SOURCE }]);
    const questions = generateStructuralQuestions(map, { count: 10, seed: 1 }).map((q) => ({ ...q, origin: "structural" }) as QuizItem);
    expect(questions.some((q) => q.id.startsWith("async-pick:"))).toBe(true); // the test is not empty
    const opened = open(emptyStore(), 1, 0, questions);
    let store = opened.store;
    let shown: PublicQuestion | null = opened.first;
    questions.forEach((item, index) => {
      if (shown === null) throw new Error("quiz ended early");
      expect(shown.id).toBe(`q${index + 1}`);
      expectNoLeak(nonChoiceStrings(shown), item, shown.prompt);
      // Wrong ids, including the internal one: the error names only the opaque id.
      for (const wrong of ["nope", item.id, secretOf(item)]) {
        const rejected = submitAnswer(store, { quizId: quizId(1), questionId: wrong, choiceNumber: 1 }, 1);
        if (rejected.type !== "error" || rejected.code !== "wrong-question") throw new Error("expected wrong-question");
        expect(rejected.currentId).toBe(`q${index + 1}`);
        expectNoLeak([rejected.currentId ?? "", mcpError(rejected.code, rejected.currentId).text], item, shown.prompt);
      }
      const accepted = submitAnswer(store, { quizId: quizId(1), questionId: shown.id, choiceNumber: 1 }, 1);
      if (accepted.type !== "accepted") throw new Error("expected accepted");
      store = accepted.store;
      shown = accepted.next;
    });
    expect(shown).toBeNull();
  });

  it("does not accept the internal id as the question id", () => {
    const item = mcq("async-pick:fetchReport");
    const { store } = open(emptyStore(), 1, 0, [item]);
    expect(submitAnswer(store, { quizId: quizId(1), questionId: "async-pick:fetchReport", choiceNumber: 1 }, 1)).toEqual({ type: "error", code: "wrong-question", currentId: "q1" });
  });
});

describe("M1 (values): no public string or error text holds the correct choice or the internal id", () => {
  /** Choice and explain questions whose internal ids hold the secret, like `async-pick:${display}`. */
  const arbSecretQuiz = fc
    .array(fc.record({ word: fc.stringMatching(/^[a-z]{4,8}$/), explain: fc.boolean() }), { minLength: 1, maxLength: 6 })
    .map((list) =>
      list.map(({ word, explain: isExplain }, index): QuizItem => {
        const secret = `${word}Zq${index}`;
        const base = { concept: "async-functions" as const, prompt: "In `src/a.ts`, which function is async?", source: { path: "src/a.ts", line: 1 }, origin: "structural" as const };
        if (isExplain) return { ...base, id: `explain:${secret}`, kind: "explain", rubric: { keyPoints: [`kp ${secret}`], modelAnswer: secret } };
        return { ...base, id: `async-pick:${secret}`, kind: "mcq", choices: ["decoyA", secret, "decoyB"], answerIndex: 1 };
      }),
    );
  const arbStep = fc.record({
    id: fc.constantFrom<"shown" | "internal" | "secret" | "nope">("shown", "internal", "secret", "nope"),
    form: fc.constantFrom<"choice" | "text" | "both" | "none">("choice", "text", "both", "none"),
    pick: fc.integer({ min: 0, max: 4 }),
  });

  it("holds over random walks of right and wrong answers", () => {
    fc.assert(
      fc.property(arbSecretQuiz, fc.array(arbStep, { minLength: 1, maxLength: 20 }), (questions, steps) => {
        const opened = open(emptyStore(), 1, 0, questions);
        let store = opened.store;
        const seen: string[] = nonChoiceStrings(opened.first);
        for (const step of steps) {
          const quiz = findQuiz(store, quizId(1));
          const current = quiz === undefined ? undefined : currentQuestion(quiz.session);
          if (quiz === undefined || current === undefined) break;
          const shownId = `q${quiz.session.outcomes.length + 1}`;
          const questionId = { shown: shownId, internal: current.id, secret: secretOf(current), nope: "nope" }[step.id];
          const result = submitAnswer(
            store,
            {
              quizId: quizId(1),
              questionId,
              ...(step.form === "choice" || step.form === "both" ? { choiceNumber: step.pick + 1 } : {}),
              ...(step.form === "text" || step.form === "both" ? { text: "an answer", grade: { score: 0.5, feedback: "fb" } } : {}),
            },
            1,
          );
          if (result.type === "error") {
            seen.push(result.currentId ?? "", mcpError(result.code, result.currentId).text);
          } else {
            store = result.store;
            if (result.next !== null) seen.push(...nonChoiceStrings(result.next)); // the reveal of the answered question is allowed to show its answer
          }
        }
        for (const item of questions) expectNoLeak(seen, item, "");
      }),
      { numRuns: 100 },
    );
  });
});