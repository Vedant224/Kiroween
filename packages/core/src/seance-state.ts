// The shape of `.seance/state.json`: what the last `seance sync` saw, the pending quiz, and the SM-2 cards (Task 7).
// Pure: a zod schema with size caps, an empty state and a serializer. Unknown keys are kept so later tasks can add fields.
import { z } from "zod";
import { QuizItemSchema, type QuizItem } from "./ai-schemas.js";
import type { Card } from "./sm2.js";
export const STATE_PATH = ".seance/state.json";
/** Size caps of the state file (bytes unless the name says chars or counts). */
export const STATE_LIMITS = {
  maxBytes: 262_144,
  maxSnapshotFiles: 200,
  maxPathChars: 500,
  maxPendingFiles: 50,
  maxQuestions: 10,
  maxCards: 200,
  maxCardKeyChars: 100,
} as const;
/** `blob:<hex hash>`, `deleted` or `other` (not a regular file). */
export type SnapshotValue = string;
/** What the last sync saw: when (ISO UTC), the HEAD commit (null when there was none) and a snapshot value per changed path. */
export interface LastSync {
  at: string;
  commit: string | null;
  files: Record<string, SnapshotValue>;
}
/** The quiz sync saved for the latest change. `files` are the map files, so `seance quiz` can ask the AI about them. */
export interface PendingQuiz {
  id: string;
  createdAt: string;
  commit: string | null;
  uncommitted: boolean;
  files: string[];
  questions: QuizItem[];
  [key: string]: unknown;
}
export interface SeanceState {
  schemaVersion: 1;
  lastSync?: LastSync;
  pendingQuiz?: PendingQuiz;
  cards: Record<string, Card>; // concept -> SM-2 card, filled by Task 7
  [key: string]: unknown;
}
const HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SNAPSHOT_VALUE = /^(blob:[0-9a-f]{40}([0-9a-f]{24})?|deleted|other)$/;
const pathSchema = z.string().min(1).max(STATE_LIMITS.maxPathChars);
const hashSchema = z.string().regex(HASH);
const lastSyncSchema = z.object({
  at: z.iso.datetime(),
  commit: hashSchema.nullable(),
  files: z
    .record(pathSchema, z.string().regex(SNAPSHOT_VALUE))
    .refine((files) => Object.keys(files).length <= STATE_LIMITS.maxSnapshotFiles, {
      message: `at most ${STATE_LIMITS.maxSnapshotFiles} snapshot files`,
    }),
});
const pendingSchema = z.looseObject({
  id: z.string().regex(/^sync-[0-9a-f]{8}$/),
  createdAt: z.iso.datetime(),
  commit: hashSchema.nullable(),
  uncommitted: z.boolean(),
  files: z.array(pathSchema).max(STATE_LIMITS.maxPendingFiles),
  questions: z.array(QuizItemSchema).max(STATE_LIMITS.maxQuestions),
});
const cardSchema = z.looseObject({
  ease: z.number().min(1.3),
  interval: z.int().min(0).max(365),
  repetitions: z.int().min(0),
  dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
/** Checks a parsed state file. Unknown keys survive at the top level, in the pending quiz and in each card. */
export const SeanceStateSchema = z.looseObject({
  schemaVersion: z.literal(1),
  lastSync: lastSyncSchema.optional(),
  pendingQuiz: pendingSchema.optional(),
  cards: z
    .record(z.string().min(1).max(STATE_LIMITS.maxCardKeyChars), cardSchema)
    .refine((cards) => Object.keys(cards).length <= STATE_LIMITS.maxCards, { message: `at most ${STATE_LIMITS.maxCards} cards` })
    .default({}),
});
/** A state with nothing in it. */
export function emptyState(): SeanceState {
  return { schemaVersion: 1, cards: {} };
}
/** Two-space JSON with a final newline, as written to disk. */
export function serializeState(state: SeanceState): string {
  return JSON.stringify(state, null, 2) + "\n";
}
