// Test helper (not part of the build): fast-check generators for quiz items, sessions, outcomes, states and dates (Task 7).
import fc from "fast-check";
import { QUIZ_CONCEPTS, type QuizItem } from "../ai-schemas.js";
import { ReviewCardSchema, cardKey, type ReviewCard } from "../quiz-cards.js";
import type { AnswerOutcome } from "../quiz-session.js";
import type { SeanceState } from "../seance-state.js";

const CHOICE_POOL = ["a", "b", "c", "dup", "dup", "\x1b[31mred\x1b[0m", "evil\u202e", "x".repeat(120), "src/app.ts", "add(a, b)"];
const PATH_POOL = ["src/a.ts", "src/b.ts", "lib/c.js", "src/very/long/path/name/file.tsx"];
const concept = fc.constantFrom(...QUIZ_CONCEPTS);
const prompt = fc.string({ minLength: 1, maxLength: 60 }).filter((text) => text.trim() !== "");
const source = fc.record({ path: fc.constantFrom(...PATH_POOL), line: fc.integer({ min: 1, max: 500 }) });

/** A valid choice question (mcq or what-if) without an id. */
const choiceItem = fc
  .record({
    concept,
    prompt,
    source,
    origin: fc.constantFrom<"ai" | "structural">("ai", "structural"),
    kind: fc.constantFrom<"mcq" | "what-if">("mcq", "what-if"),
    choices: fc.array(fc.constantFrom(...CHOICE_POOL), { minLength: 2, maxLength: 4 }),
    pick: fc.nat(3),
  })
  .map(({ pick, choices, ...rest }) => ({ ...rest, choices, answerIndex: pick % choices.length }));

const explainItem = fc.record({
  concept,
  prompt,
  source,
  origin: fc.constantFrom<"ai" | "structural">("ai", "structural"),
  kind: fc.constant<"explain">("explain"),
  rubric: fc.record({ keyPoints: fc.array(fc.string({ minLength: 3, maxLength: 40 }), { minLength: 1, maxLength: 5 }) }),
});

/** A valid quiz item with the given id. */
export function arbItemWithId(id: string): fc.Arbitrary<QuizItem> {
  return fc.oneof(choiceItem, explainItem).map((item) => ({ ...item, id }) as QuizItem);
}

/** A valid quiz item (any id). */
export const arbItem: fc.Arbitrary<QuizItem> = fc.string({ minLength: 1, maxLength: 20 }).chain((id) => arbItemWithId(`q:${id}`));

/** 1-10 valid items with unique ids. */
export const arbQuiz: fc.Arbitrary<QuizItem[]> = fc
  .array(fc.oneof(choiceItem, explainItem), { minLength: 1, maxLength: 10 })
  .map((items) => items.map((item, index) => ({ ...item, id: `q${index}` }) as QuizItem));

/** One valid outcome for the question: a choice index in range, or a graded score. */
export function arbOutcomeFor(question: QuizItem): fc.Arbitrary<AnswerOutcome> {
  if (question.kind === "explain") {
    return fc.record({ score: fc.constantFrom(0, 0.2, 0.25, 0.4, 0.5, 0.67, 0.7, 0.8, 0.9, 1), rough: fc.boolean() }).map((value) => ({ questionId: question.id, kind: "graded" as const, ...value }));
  }
  const count = question.choices.length;
  return fc.integer({ min: 0, max: count - 1 }).map((choiceIndex) => ({ questionId: question.id, kind: "choice" as const, choiceIndex, correct: choiceIndex === question.answerIndex }));
}

/** A quiz with one valid outcome per question. */
export const arbQuizWithOutcomes: fc.Arbitrary<{ questions: QuizItem[]; outcomes: AnswerOutcome[] }> = arbQuiz.chain((questions) =>
  fc.tuple(...questions.map(arbOutcomeFor)).map((outcomes) => ({ questions, outcomes })),
);

/** Dates from 2026-01-01 to 2027-12-31 as YYYY-MM-DD. */
export const arbDate: fc.Arbitrary<string> = fc.integer({ min: 0, max: 729 }).map((days) => new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10));

const arbSm2 = fc.record({
  ease: fc.integer({ min: 130, max: 300 }).map((n) => n / 100),
  interval: fc.integer({ min: 0, max: 365 }),
  repetitions: fc.integer({ min: 0, max: 20 }),
  dueAt: arbDate,
});

const arbReviewCard: fc.Arbitrary<{ key: string; card: ReviewCard }> = fc.tuple(arbItem, arbSm2, arbDate, fc.integer({ min: 0, max: 50 })).map(([item, sm2, addedAt, reviews]) => ({
  key: cardKey(item),
  card: { ...sm2, concept: item.concept, question: item, addedAt, reviews },
}));

const arbPlainCard = fc.tuple(fc.stringMatching(/^[a-z]{1,8}$/), arbSm2, fc.dictionary(fc.stringMatching(/^x[a-z]{1,5}$/), fc.string({ maxLength: 8 }), { maxKeys: 2 })).map(([name, sm2, extra]) => ({
  key: `plain:${name}`,
  card: { ...extra, ...sm2 } as unknown as ReviewCard,
}));

const arbPending = fc
  .record({
    hex: fc.stringMatching(/^[0-9a-f]{8}$/),
    questions: fc.array(arbItem, { maxLength: 3 }),
    progress: fc.option(fc.record({ attempts: fc.integer({ min: 0, max: 20 }) }), { nil: undefined }),
  })
  .map(({ hex, questions, progress }) => ({
    id: `sync-${hex}`,
    createdAt: "2026-11-30T09:00:00.000Z",
    commit: null,
    uncommitted: true,
    files: ["src/a.ts"],
    questions: questions.map((item, index) => ({ ...item, id: `p${index}` }) as QuizItem),
    ...(progress ?? {}),
  }));

/** A state that passes `SeanceStateSchema`: 0-30 cards (review cards, plain cards, extra keys), an optional pending quiz, random top-level keys. */
export const arbState: fc.Arbitrary<SeanceState> = fc
  .record({
    review: fc.array(arbReviewCard, { maxLength: 20 }),
    plain: fc.array(arbPlainCard, { maxLength: 10 }),
    pending: fc.option(arbPending, { nil: undefined }),
    extras: fc.dictionary(fc.stringMatching(/^z[a-z]{1,5}$/), fc.oneof(fc.string({ maxLength: 10 }), fc.integer()), { maxKeys: 3 }),
    withLastSync: fc.boolean(),
  })
  .map(({ review, plain, pending, extras, withLastSync }) => {
    const cards: Record<string, unknown> = {};
    for (const entry of [...review, ...plain]) cards[entry.key] = entry.card;
    return {
      ...extras,
      schemaVersion: 1 as const,
      ...(withLastSync ? { lastSync: { at: "2026-11-29T08:00:00.000Z", commit: null, files: { "src/a.ts": "deleted" } } } : {}),
      ...(pending === undefined ? {} : { pendingQuiz: pending }),
      cards,
    } as SeanceState;
  });

/**
 * A state, a quiz and a date where some questions hit cards that already exist (changed after review, so the "existing card" branches of
 * `applyQuizResult` run inside a property). Each question is fresh (from `arbQuiz`), `stored` (the `question` of a valid card of the
 * state, so its key has a valid card) or `corrupt` (a fresh question whose key holds a card that fails `ReviewCardSchema`).
 */
export const arbQuizAgainstState: fc.Arbitrary<{ state: SeanceState; questions: QuizItem[]; today: string }> = fc
  .tuple(arbState, arbQuiz, arbDate, fc.array(fc.tuple(fc.constantFrom("fresh", "stored", "corrupt"), fc.nat(100)), { minLength: 10, maxLength: 10 }))
  .map(([state, fresh, today, modes]) => {
    const cards: Record<string, unknown> = { ...state.cards };
    const validQuestions: QuizItem[] = Object.values(cards).flatMap((card) => {
      const parsed = ReviewCardSchema.safeParse(card);
      return parsed.success ? [parsed.data.question as QuizItem] : [];
    });
    const keys = new Set<string>();
    const ids = new Set<string>();
    const questions: QuizItem[] = [];
    fresh.forEach((item, index) => {
      const [mode, pick] = modes[index] ?? ["fresh", 0];
      let question = item;
      if (mode === "stored" && validQuestions.length > 0) question = validQuestions[pick % validQuestions.length] as QuizItem;
      const key = cardKey(question);
      if (keys.has(key) || ids.has(question.id)) return; // a session needs unique ids; keep one question per key
      if (mode === "corrupt" && !Object.hasOwn(cards, key)) cards[key] = { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01" };
      keys.add(key);
      ids.add(question.id);
      questions.push(question);
    });
    return { state: { ...state, cards } as SeanceState, questions, today };
  });
