// Review cards and state updates for `seance quiz` and `seance review` (Task 7): card keys, schemas for the fields
// this task adds to `.seance/state.json`, which cards are due, and how a quiz or a review changes the state. Pure.
import { z } from "zod";
import { QUIZ_CONCEPTS, QuizItemSchema, type QuizConcept, type QuizItem } from "./ai-schemas.js";
import { isComplete, qualityFor, type AnswerOutcome, type QuizSession, type QuizSource, type QuizSummary } from "./quiz-session.js";
import { STATE_LIMITS, serializeState, type PendingQuiz, type SeanceState } from "./seance-state.js";
import { newCard, nextReview, type Card } from "./sm2.js";
import { fnv1a32 } from "./structural-questions.js";
import { isExcludedPath } from "./sync-changes.js";

/** Most cards one `seance review` run asks about. */
export const MAX_REVIEW_PER_SESSION = 20;
/** Most files `seance quiz` reads when there is no pending quiz. */
export const MAX_QUIZ_FILES = 50;
const MAX_COUNT = 100_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written YYYY-MM-DD (2026-02-30 is not). */
function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === value;
}
const dateSchema = z.string().refine(isRealDate, { message: "not a calendar date" });

/** An SM-2 card plus what Task 7 stores with it: the concept, the question as asked, when it was added and how often it was reviewed. */
export interface ReviewCard extends Card {
  concept: QuizConcept;
  question: QuizItem;
  addedAt: string;
  reviews: number;
  [key: string]: unknown;
}
/** Checks a stored card: the SM-2 fields as in `seance-state.ts`, plus the Task 7 fields. Unknown keys survive. */
export const ReviewCardSchema = z.looseObject({
  ease: z.number().min(1.3),
  interval: z.int().min(0).max(365),
  repetitions: z.int().min(0),
  dueAt: dateSchema,
  concept: z.enum(QUIZ_CONCEPTS),
  question: QuizItemSchema,
  addedAt: dateSchema,
  reviews: z.int().min(0).max(MAX_COUNT),
});

/** What the pending quiz remembers about runs of `seance quiz`. */
export interface QuizProgress {
  attempts: number;
  lastResult?: { at: string; score: number; understood: boolean; source: QuizSource };
}
export const QuizProgressSchema = z.looseObject({
  attempts: z.int().min(0).max(MAX_COUNT).default(0),
  lastResult: z
    .object({
      at: z.iso.datetime(),
      score: z.number().min(0).max(1),
      understood: z.boolean(),
      source: z.enum(["offline", "local-ai", "hosted", "structural"]),
    })
    .optional(),
});

/** The progress of a pending quiz; `{ attempts: 0 }` when there is none or its progress fields are invalid. */
export function readProgress(pending: PendingQuiz | undefined): QuizProgress {
  if (pending === undefined) return { attempts: 0 };
  const parsed = QuizProgressSchema.safeParse(pending);
  if (!parsed.success) return { attempts: 0 };
  const { attempts, lastResult } = parsed.data;
  return lastResult === undefined ? { attempts } : { attempts, lastResult };
}

/** `{concept}:{8 hex}` from the path, kind and prompt (not the id, which repeats across AI quizzes, and not the choice order). */
export function cardKey(item: QuizItem): string {
  const hash = fnv1a32(`${item.source?.path ?? ""}\n${item.kind}\n${item.prompt}`).toString(16).padStart(8, "0");
  return `${item.concept}:${hash}`;
}

/** The seed of a quiz: from the pending quiz id, else from the picked paths. */
export function quizSeed(pending: PendingQuiz | undefined, paths: readonly string[]): number {
  if (pending !== undefined) {
    const seed = Number.parseInt(pending.id.slice(5), 16);
    if (Number.isFinite(seed)) return seed;
  }
  return fnv1a32(paths.join("\n"));
}

const QUIZ_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

/** JS and TS paths that are not excluded, unique, sorted by UTF-16 and cut to 50. */
export function pickQuizFiles(paths: readonly string[]): string[] {
  const kept = [...new Set(paths)].filter((path) => QUIZ_EXTENSIONS.has(extensionOf(path)) && !isExcludedPath(path));
  kept.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return kept.slice(0, MAX_QUIZ_FILES);
}

/** Everything `applyQuizResult` needs about a finished quiz. `today` is the local date, `at` an ISO UTC time. */
export interface QuizRecord {
  quizId: string | null;
  summary: QuizSummary;
  session: QuizSession;
  today: string;
  at: string;
  source: QuizSource;
}
export interface QuizApply {
  state: SeanceState;
  added: string[];
  updated: string[];
  notAdded: number;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The card stored under a key, when it passes `ReviewCardSchema`. */
function validCard(cards: Readonly<Record<string, Card>>, key: string): ReviewCard | undefined {
  if (!Object.hasOwn(cards, key)) return undefined;
  const parsed = ReviewCardSchema.safeParse(cards[key]);
  return parsed.success ? (parsed.data as ReviewCard) : undefined;
}

/**
 * The state after a quiz. Missed questions without a card become new cards (rated from the answer); a question whose
 * key has a valid card updates it; correct answers never add a card. The input state is not changed.
 */
export function applyQuizResult(state: SeanceState, record: QuizRecord): QuizApply {
  if (!isComplete(record.session)) throw new RangeError("the quiz is not complete");
  const cards: Record<string, Card> = { ...state.cards };
  const next: SeanceState = { ...state, cards };
  const pending = state.pendingQuiz;
  if (pending !== undefined && record.quizId !== null && pending.id === record.quizId) {
    next.pendingQuiz = {
      ...pending,
      attempts: Math.min(MAX_COUNT, readProgress(pending).attempts + 1),
      lastResult: { at: record.at, score: record.summary.result.score, understood: record.summary.gate.understood, source: record.source },
    };
  }
  const added: string[] = [];
  const updated: string[] = [];
  let notAdded = 0;
  const handled = new Set<string>();
  record.session.questions.forEach((item, index) => {
    const outcome = record.session.outcomes[index];
    const key = cardKey(item);
    if (outcome === undefined || handled.has(key)) return;
    handled.add(key);
    const quality = qualityFor(outcome);
    if (Object.hasOwn(cards, key)) {
      const card = validCard(cards, key);
      if (card === undefined) return; // an invalid card is left alone
      const moved: ReviewCard = { ...card, ...nextReview(card, quality, record.today), reviews: card.reviews + 1 };
      cards[key] = moved;
      updated.push(key);
      return;
    }
    if (quality >= 3) return;
    const candidate: ReviewCard = { ...nextReview(newCard(record.today), quality, record.today), concept: item.concept, question: item, addedAt: record.today, reviews: 0 };
    if (Object.keys(cards).length >= STATE_LIMITS.maxCards) {
      notAdded += 1;
      return;
    }
    cards[key] = candidate;
    if (utf8Bytes(serializeState(next)) > STATE_LIMITS.maxBytes) {
      delete cards[key];
      notAdded += 1;
      return;
    }
    added.push(key);
  });
  return { state: next, added, updated, notAdded };
}

export interface DueCard {
  key: string;
  card: ReviewCard;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Valid cards due on or before `today`, oldest first (then by key), at most `limit`. `invalid` counts every entry that fails `ReviewCardSchema`. */
export function dueCards(cards: Readonly<Record<string, Card>>, today: string, limit: number = MAX_REVIEW_PER_SESSION): { due: DueCard[]; invalid: number } {
  const due: DueCard[] = [];
  let invalid = 0;
  for (const key of Object.keys(cards)) {
    const card = validCard(cards, key);
    if (card === undefined) invalid += 1;
    else if (card.dueAt <= today) due.push({ key, card });
  }
  due.sort((a, b) => compareText(a.card.dueAt, b.card.dueAt) || compareText(a.key, b.key));
  return { due: due.slice(0, Math.max(0, limit)), invalid };
}

/** The earliest `dueAt` of a valid card, or undefined when there is none. */
export function nextDueDate(cards: Readonly<Record<string, Card>>): string | undefined {
  let earliest: string | undefined;
  for (const key of Object.keys(cards)) {
    const card = validCard(cards, key);
    if (card !== undefined && (earliest === undefined || card.dueAt < earliest)) earliest = card.dueAt;
  }
  return earliest;
}

export interface ReviewOutcome {
  key: string;
  outcome: AnswerOutcome;
}

/** The state after a review: each reviewed card moves on by its quality. A key that is missing or invalid is ignored. */
export function applyReviewResult(state: SeanceState, reviews: readonly ReviewOutcome[], today: string): SeanceState {
  const cards: Record<string, Card> = { ...state.cards };
  for (const { key, outcome } of reviews) {
    const card = validCard(cards, key);
    if (card === undefined) continue;
    const moved: ReviewCard = { ...card, ...nextReview(card, qualityFor(outcome), today), reviews: card.reviews + 1 };
    cards[key] = moved;
  }
  return { ...state, cards };
}
