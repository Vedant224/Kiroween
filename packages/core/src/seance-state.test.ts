// Tests for the state file schema: example E9 and property P10 (extra keys survive a write and read).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { STATE_PATH, SeanceStateSchema, emptyState, serializeState } from "./seance-state.js";
const HASH = "a".repeat(40);
const question = {
  id: "exports:add",
  concept: "exports",
  kind: "mcq",
  prompt: "Which function does `math.ts` export?",
  choices: ["add", "sub"],
  answerIndex: 0,
  source: { path: "src/math.ts", line: 1 },
  origin: "structural",
};
const goodState = {
  schemaVersion: 1,
  lastSync: { at: "2026-11-30T14:05:00.000Z", commit: HASH, files: { "src/a.ts": `blob:${HASH}`, "src/b.ts": "deleted", "x": "other" } },
  pendingQuiz: { id: "sync-0123abcd", createdAt: "2026-11-30T14:05:00.000Z", commit: null, uncommitted: true, files: ["src/a.ts"], questions: [question] },
  cards: { exports: { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" } },
};
describe("SeanceStateSchema (E9)", () => {
  it("fills in empty cards", () => {
    expect(SeanceStateSchema.parse({ schemaVersion: 1 })).toEqual({ schemaVersion: 1, cards: {} });
    expect(emptyState()).toEqual({ schemaVersion: 1, cards: {} });
  });
  it("accepts a full state", () => {
    expect(SeanceStateSchema.safeParse(goodState).success).toBe(true);
  });
  it("rejects a wrong version, a bad commit, a bad snapshot value, too many files and too many questions", () => {
    expect(SeanceStateSchema.safeParse({ schemaVersion: 2 }).success).toBe(false);
    const withLast = (lastSync: unknown) => SeanceStateSchema.safeParse({ schemaVersion: 1, lastSync }).success;
    const at = "2026-11-30T14:05:00.000Z";
    expect(withLast({ at, commit: "HEAD; rm -rf", files: {} })).toBe(false);
    expect(withLast({ at, commit: null, files: { a: "blob:xyz" } })).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`f${i}.ts`, "other"]));
    expect(withLast({ at, commit: null, files: many })).toBe(false);
    const ok = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`f${i}.ts`, "other"]));
    expect(withLast({ at, commit: null, files: ok })).toBe(true);
    const pending = (n: number) => ({ ...goodState.pendingQuiz, questions: Array.from({ length: n }, () => question) });
    expect(SeanceStateSchema.safeParse({ schemaVersion: 1, pendingQuiz: pending(11) }).success).toBe(false);
    expect(SeanceStateSchema.safeParse({ schemaVersion: 1, pendingQuiz: pending(10) }).success).toBe(true);
  });
  it("keeps unknown keys", () => {
    const parsed = SeanceStateSchema.parse({ schemaVersion: 1, results: [1] });
    expect(parsed["results"]).toEqual([1]);
  });
  it("uses the documented path", () => {
    expect(STATE_PATH).toBe(".seance/state.json");
  });
});
describe("P10: round trip keeps extra keys", () => {
  it("parse(JSON.parse(serializeState(parsed))) equals parsed", () => {
    const extraKey = fc.string({ minLength: 1, maxLength: 8 }).filter((key) => !["schemaVersion", "lastSync", "pendingQuiz", "cards", "__proto__"].includes(key));
    const extra = fc.dictionary(extraKey, fc.oneof(fc.integer(), fc.string(), fc.array(fc.integer(), { maxLength: 3 })), { maxKeys: 4 });
    fc.assert(
      fc.property(extra, extra, fc.boolean(), (top, cardExtra, withPending) => {
        const input = {
          ...top,
          ...goodState,
          pendingQuiz: withPending ? { ...cardExtra, ...goodState.pendingQuiz } : undefined,
          cards: { exports: { ...cardExtra, ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" } },
        };
        const parsed = SeanceStateSchema.parse(input);
        const again = SeanceStateSchema.parse(JSON.parse(serializeState(parsed)));
        expect(again).toEqual(parsed);
        for (const key of Object.keys(top)) expect(again[key]).toEqual(top[key]);
      }),
      { numRuns: 100 },
    );
  });
});
