// Tests for stored state: examples X5, X11 (storage part) and properties W6, W10.
import fc from "fast-check";
import { DEFAULT_PASS_MARK, ReviewCardSchema, applyQuizResult, emptyState, finishSession } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
import { safeStorage } from "./storage.js";
import type { StorageLike } from "./storage.js";
import { STORAGE_KEYS, consentJson, parseConsent, parseLastResult, parseStoredState } from "./stored-state.js";
import type { LastResult } from "./stored-state.js";
import { arbItems, wrongOutcomes } from "./test-support/arb.js";

const MCQ: QuizItem = {
  id: "q1",
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  choices: ["src/math.ts", "src/other.ts"],
  answerIndex: 0,
  source: { path: "src/math.ts", line: 1 },
  origin: "structural",
};

const GOOD_CARD = { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01", concept: "exports", question: MCQ, addedAt: "2026-11-30", reviews: 0 };

describe("parseStoredState (X5)", () => {
  it("returns an empty state for nothing stored", () => {
    const load = parseStoredState(null);
    expect(load).toEqual({ state: emptyState(), status: "empty", dropped: 0 });
  });

  it("resets on text that is not JSON", () => {
    expect(parseStoredState("{")).toMatchObject({ status: "reset", dropped: 0, state: { cards: {} } });
  });

  it("resets on the wrong shape and on too big a value", () => {
    expect(parseStoredState('{"schemaVersion":2,"cards":{}}').status).toBe("reset");
    expect(parseStoredState("[]").status).toBe("reset");
    expect(parseStoredState("a".repeat(262_145)).status).toBe("reset");
  });

  it("keeps valid cards and counts the ones it drops", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      lastSync: { at: "2026-11-30T10:00:00.000Z", commit: null, files: {} },
      cards: { "exports:0000abcd": GOOD_CARD, x: { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01" } },
    });
    const load = parseStoredState(raw);
    expect(load.status).toBe("ok");
    expect(load.dropped).toBe(1);
    expect(Object.keys(load.state.cards)).toEqual(["exports:0000abcd"]);
    expect(load.state).not.toHaveProperty("lastSync");
  });

  it("X5b: a card stored under the key __proto__ is dropped and counted, and never touches the prototype", () => {
    // JSON text on purpose: an object literal with `__proto__` would set the prototype instead of making a key.
    const raw = `{"schemaVersion":1,"cards":{"__proto__":${JSON.stringify(GOOD_CARD)},"exports:0000abcd":${JSON.stringify(GOOD_CARD)}}}`;
    const load = parseStoredState(raw);
    expect(load.status).toBe("ok");
    expect(load.dropped).toBe(1);
    expect(Object.getPrototypeOf(load.state.cards)).toBe(Object.prototype);
    expect(Object.keys(load.state.cards)).toEqual(["exports:0000abcd"]);
    expect(load.state.cards).not.toHaveProperty("concept");
  });
});

describe("parseStoredState properties", () => {
  it("W6: never throws and keeps only valid cards, at most 200", () => {
    const arbRaw = fc.oneof(
      fc.string({ maxLength: 100 }),
      fc.constant(null),
      fc.json({ maxDepth: 3 }),
      fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 }), { maxKeys: 4 }).map((cards) => JSON.stringify({ schemaVersion: 1, cards })),
    );
    fc.assert(
      fc.property(arbRaw, (raw) => {
        const load = parseStoredState(raw);
        const cards = Object.values(load.state.cards);
        expect(cards.length).toBeLessThanOrEqual(200);
        for (const card of cards) expect(ReviewCardSchema.safeParse(card).success).toBe(true);
      }),
    );
  });

  it("W6: a state written by applyQuizResult is read back the same", () => {
    fc.assert(
      fc.property(arbItems(8), (items) => {
        const session = { questions: items, outcomes: wrongOutcomes(items) };
        const summary = finishSession(session, { mode: "soft", passMark: DEFAULT_PASS_MARK });
        const applied = applyQuizResult(emptyState(), { quizId: null, summary, session, today: "2026-11-30", at: "2026-11-30T10:00:00.000Z", source: "hosted" });
        const load = parseStoredState(JSON.stringify(applied.state));
        expect(load.status).toBe("ok");
        expect(load.dropped).toBe(0);
        expect(load.state).toEqual(applied.state);
      }),
    );
  });
});

describe("last result and consent", () => {
  const RESULT: LastResult = {
    at: "2026-11-30T10:00:00.000Z",
    score: 0.6,
    understood: false,
    servedBy: "gemini",
    model: "gemini-test",
    local: false,
    questions: 5,
    missed: 2,
    source: "demo",
  };

  it("reads a valid last result and rejects bad ones", () => {
    expect(parseLastResult(JSON.stringify(RESULT))).toEqual(RESULT);
    expect(parseLastResult(null)).toBeUndefined();
    expect(parseLastResult("{")).toBeUndefined();
    expect(parseLastResult(JSON.stringify({ ...RESULT, score: 1.5 }))).toBeUndefined();
    expect(parseLastResult(JSON.stringify({ ...RESULT, servedBy: "keyword" }))).toBeUndefined();
    expect(parseLastResult(JSON.stringify({ ...RESULT, extra: 1 }))).toBeUndefined();
    expect(parseLastResult(JSON.stringify({ ...RESULT, at: "yesterday" }))).toBeUndefined();
    expect(parseLastResult(JSON.stringify({ ...RESULT, questions: 0 }))).toBeUndefined();
    expect(parseLastResult(" ".repeat(2_049))).toBeUndefined();
  });

  it("reads consent only in its exact shape", () => {
    expect(parseConsent(consentJson(new Date("2026-11-30T10:00:00.000Z")))).toBe(true);
    expect(parseConsent(null)).toBe(false);
    expect(parseConsent("true")).toBe(false);
    expect(parseConsent('{"pastedCode":"always","at":"2026-11-30T10:00:00.000Z"}')).toBe(false);
    expect(parseConsent('{"pastedCode":"dont-ask","at":"2026-11-30T10:00:00.000Z","x":1}')).toBe(false);
  });

  it("W10: never throws, and a valid last result survives a JSON round trip", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 80 }), fc.constant(null), fc.json({ maxDepth: 2 })), (raw) => {
        const result = parseLastResult(raw);
        if (result !== undefined) expect(parseLastResult(JSON.stringify(result))).toEqual(result);
        expect(typeof parseConsent(raw)).toBe("boolean");
      }),
    );
    const arbResult = fc.record(
      {
        at: fc.date({ min: new Date("2026-01-01"), max: new Date("2027-12-31"), noInvalidDate: true }).map((date) => date.toISOString()),
        score: fc.double({ min: 0, max: 1, noNaN: true }),
        understood: fc.boolean(),
        servedBy: fc.constantFrom("gemini", "nvidia", "openrouter", "structural"),
        model: fc.string({ minLength: 1, maxLength: 30 }),
        local: fc.boolean(),
        questions: fc.integer({ min: 1, max: 10 }),
        missed: fc.integer({ min: 0, max: 10 }),
        source: fc.constantFrom("demo", "paste"),
      },
      { requiredKeys: ["at", "score", "understood", "servedBy", "local", "questions", "missed", "source"] },
    );
    fc.assert(
      fc.property(arbResult, (value) => {
        const result = parseLastResult(JSON.stringify(value));
        expect(result).toEqual(value);
        expect(parseLastResult(JSON.stringify(result))).toEqual(result);
      }),
    );
  });

  it("uses only the three seance:v1 keys", () => {
    expect(Object.values(STORAGE_KEYS)).toEqual(["seance:v1:state", "seance:v1:last-result", "seance:v1:consent"]);
  });
});

describe("safeStorage (X11)", () => {
  function memory(): StorageLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    };
  }

  it("reads, writes and removes", () => {
    const storage = safeStorage(() => memory());
    const mem = memory();
    const safe = safeStorage(() => mem);
    expect(storage.read("a")).toBeNull();
    expect(safe.write("a", "1")).toBe(true);
    expect(safe.read("a")).toBe("1");
    expect(safe.remove("a")).toBe(true);
    expect(safe.read("a")).toBeNull();
  });

  it("returns false from write when setItem throws (quota)", () => {
    const full: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(safeStorage(() => full).write("a", "1")).toBe(false);
  });

  it("survives blocked storage: getting it throws, or it is missing", () => {
    const blocked = safeStorage(() => {
      throw new Error("SecurityError");
    });
    expect(blocked.read("a")).toBeNull();
    expect(blocked.write("a", "1")).toBe(false);
    expect(blocked.remove("a")).toBe(false);
    const missing = safeStorage(() => undefined);
    expect(missing.read("a")).toBeNull();
    expect(missing.write("a", "1")).toBe(false);
    expect(missing.remove("a")).toBe(false);
  });
});
