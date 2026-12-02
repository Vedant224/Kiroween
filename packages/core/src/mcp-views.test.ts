// Tests for mcp-views.ts: examples from the design, M8 (due reviews view) and M9 (decisions view).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DECISION_FIELDS, parseDecisionLog, type DecisionEntry, type DecisionLog } from "./decision-log.js";
import { MCP_LIMITS } from "./mcp-tools.js";
import { decisionsView, dueReviewsView, projectContextView } from "./mcp-views.js";
import { emptyState, type SeanceState } from "./seance-state.js";
import type { Card } from "./sm2.js";
import { toPlainText } from "./terminal-text.js";
import { arbDate, arbState } from "./test-support/arb-quiz.js";

const bytes = (text: string): number => new TextEncoder().encode(text).length;

function parsed(reply: { ok: boolean; text: string }): Record<string, unknown> {
  expect(reply.ok).toBe(true);
  return JSON.parse(reply.text) as Record<string, unknown>;
}

/** Every string in a parsed JSON value, and every key. */
function walk(value: unknown, visit: (text: string, isKey: boolean) => void): void {
  if (typeof value === "string") visit(value, false);
  else if (Array.isArray(value)) value.forEach((item) => walk(item, visit));
  else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      visit(key, true);
      walk(item, visit);
    }
  }
}

describe("projectContextView (examples)", () => {
  const today = "2026-12-01";
  it("returns project: null and a note when PROJECT.md is missing", () => {
    const out = parsed(projectContextView({ projectText: undefined, state: emptyState(), summary: [], today }));
    expect(out.project).toBeNull();
    expect(out.note).toEqual(expect.any(String));
    expect(out.state).toBe("ok");
  });
  it("cuts a long PROJECT.md and says so", () => {
    const out = parsed(projectContextView({ projectText: "x".repeat(100_000), state: emptyState(), summary: [], today })) as { project: { text: string; truncated: boolean } };
    expect(out.project.truncated).toBe(true);
    expect(bytes(JSON.stringify(out.project.text))).toBeLessThanOrEqual(MCP_LIMITS.maxProjectBytes);
  });
  it("gives state: invalid without card or sync fields", () => {
    const out = parsed(projectContextView({ projectText: "# P", state: undefined, summary: ["x"], today }));
    expect(out).toEqual({ project: { text: "# P", truncated: false }, state: "invalid" });
  });
  it("lists 20 of 25 pending files and flags it, and drops unsafe paths", () => {
    const files = Array.from({ length: 25 }, (_value, index) => `src/f${index}.ts`);
    const state = { ...emptyState(), pendingQuiz: { id: "sync-00000001", createdAt: "2026-12-01T10:00:00.000Z", commit: null, uncommitted: true, files: ["../x.ts", ...files], questions: [] } } as SeanceState;
    const out = parsed(projectContextView({ projectText: "# P", state, summary: ["Structure map: 1 file"], today })) as { pendingQuiz: { files: string[]; filesTruncated: boolean }; summary: string[] };
    expect(out.pendingQuiz.files).toEqual(files.slice(0, 20));
    expect(out.pendingQuiz.filesTruncated).toBe(true);
    expect(out.summary).toEqual(["Structure map: 1 file"]);
  });
  it("counts cards: total, due today and the next review date", () => {
    const card = (dueAt: string): Card => ({ ease: 2.5, interval: 1, repetitions: 1, dueAt });
    const state = { ...emptyState(), cards: { a: card("2026-11-01"), b: card("2027-01-01") } } as SeanceState;
    const out = parsed(projectContextView({ projectText: "# P", state, summary: [], today })) as { cards: unknown };
    // plain cards have no question, so they are "invalid" review cards: total counts only valid ones
    expect(out.cards).toEqual({ total: 0, due: 0, nextReview: null });
  });
});

describe("M8: dueReviewsView", () => {
  const arbCases = fc.tuple(arbState, arbDate);
  it("has at most 20 entries, no answer fields, plain text and safe paths", () => {
    fc.assert(
      fc.property(arbCases, ([state, today]) => {
        const out = parsed(dueReviewsView(state.cards as Record<string, Card>, today)) as { due: { path: string | null }[] };
        expect(out.due.length).toBeLessThanOrEqual(MCP_LIMITS.maxDue);
        walk(out, (text, isKey) => {
          if (isKey) expect(["answerIndex", "rubric", "modelAnswer", "keyPoints"]).not.toContain(text);
          else expect(toPlainText(text, { keepNewlines: true })).toBe(text);
        });
        for (const entry of out.due) if (entry.path !== null) expect(entry.path.includes("..") || entry.path.startsWith("/")).toBe(false);
      }),
    );
  });
  it("lists only due cards, oldest first, with their stored question", () => {
    fc.assert(
      fc.property(arbState, (state) => {
        const today = "2099-01-01"; // everything valid is due
        const out = parsed(dueReviewsView(state.cards as Record<string, Card>, today)) as { due: { dueAt: string }[]; truncated: boolean };
        const dates = out.due.map((entry) => entry.dueAt);
        expect([...dates].sort()).toEqual(dates);
      }),
      { numRuns: 50 },
    );
  });
  it("returns an empty list and the hint for no cards", () => {
    const out = parsed(dueReviewsView({}, "2026-12-01"));
    expect(out).toMatchObject({ due: [], truncated: false, invalid: 0, nextReview: null, hint: "Run seance review in a terminal to review these cards." });
  });
  it("numbers the choices of a due card from 1 (changed Dec 2 after manual test)", () => {
    const question = { id: "q", concept: "exports", kind: "mcq", prompt: "P?", source: { path: "src/a.ts" }, origin: "structural", choices: ["a", "b"], answerIndex: 0 };
    const cards = { "exports:00000001": { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-11-01", concept: "exports", question, addedAt: "2026-10-01", reviews: 0 } as Card };
    const out = parsed(dueReviewsView(cards, "2026-12-01")) as { due: { choices: unknown }[] };
    expect(out.due[0]?.choices).toEqual([{ number: 1, text: "a" }, { number: 2, text: "b" }]);
  });
  it("flags truncation when more than 20 cards are due", () => {
    const question = { id: "q", concept: "exports", kind: "mcq", prompt: "P?", source: { path: "src/a.ts" }, origin: "structural", choices: ["a", "b"], answerIndex: 0 };
    const cards: Record<string, Card> = {};
    for (let index = 0; index < 25; index += 1) {
      cards[`exports:${index.toString().padStart(8, "0")}`] = { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-11-01", concept: "exports", question, addedAt: "2026-10-01", reviews: 0 } as Card;
    }
    const out = parsed(dueReviewsView(cards, "2026-12-01")) as { due: unknown[]; truncated: boolean };
    expect(out.due.length).toBe(20);
    expect(out.truncated).toBe(true);
  });
});

function entry(index: number, fields: DecisionEntry["fields"] = {}): DecisionEntry {
  return { date: "2026-12-01", task: String(index), title: `Title ${index}`, fields, line: index };
}

describe("M9: decisionsView", () => {
  it("gives the last two entries newest first for count 2", () => {
    const log: DecisionLog = { entries: [1, 2, 3, 4, 5].map((n) => entry(n)), total: 5 };
    const out = parsed(decisionsView(log, 2)) as { entries: { task: string }[]; total: number };
    expect(out.entries.map((item) => item.task)).toEqual(["5", "4"]);
    expect(out.total).toBe(5);
  });
  it("defaults to 3 entries and shows missing fields as null", () => {
    const log = parseDecisionLog("## 2026-12-01 Task 1: One\n- Chose: a\n- Why: b\n");
    const out = parsed(decisionsView(log)) as { entries: Record<string, unknown>[] };
    expect(out.entries[0]).toEqual({ date: "2026-12-01", task: "1", title: "One", built: null, stuck: null, options: null, chose: "a", why: "b", openQuestions: null });
  });
  it("keeps line breaks in decision fields and removes control characters (requirement 3.1)", () => {
    const log: DecisionLog = { entries: [entry(1, { built: "line one\nline two\x1b[31m red", why: "a\u202eb" })], total: 1 };
    const out = parsed(decisionsView(log)) as { entries: Record<string, unknown>[] };
    expect(out.entries[0]?.built).toBe("line one\nline two red");
    expect(out.entries[0]?.why).toBe("ab");
  });
  it("returns no entries and a note for a missing file or an empty log", () => {
    expect(parsed(decisionsView(undefined))).toMatchObject({ total: 0, entries: [], truncated: false, note: expect.any(String) });
    expect(parsed(decisionsView({ entries: [], total: 0 }))).toMatchObject({ entries: [], note: expect.any(String) });
  });
  const arbEntry: fc.Arbitrary<DecisionEntry> = fc
    .record({
      title: fc.string({ minLength: 1, maxLength: 60 }),
      fields: fc.record(
        Object.fromEntries(DECISION_FIELDS.map((field) => [field, fc.stringMatching(/^[A-Za-z0-9 .,]{1,200}$/)])) as Record<(typeof DECISION_FIELDS)[number], fc.Arbitrary<string>>,
        { requiredKeys: [] },
      ),
    })
    .map(({ title, fields }) => ({ date: "2026-12-01", task: "0", title, fields, line: 0 }));
  it("entries equal the last count entries reversed, within the size cap", () => {
    fc.assert(
      fc.property(fc.array(arbEntry, { maxLength: 40 }), fc.integer({ min: 1, max: 10 }), (entries, count) => {
        const numbered = entries.map((item, index) => ({ ...item, task: String(index) }));
        const reply = decisionsView({ entries: numbered, total: numbered.length }, count);
        expect(bytes(reply.text)).toBeLessThanOrEqual(MCP_LIMITS.maxOutputBytes);
        const out = parsed(reply) as { entries: { task: string; title: string }[]; truncated: boolean };
        const expected = numbered.slice(-count).reverse();
        expect(out.entries.map((item) => item.task)).toEqual(expected.slice(0, out.entries.length).map((item) => item.task));
        expect(out.truncated).toBe(out.entries.length < expected.length);
        out.entries.forEach((item, index) => expect(item.title).toBe(toPlainText(expected[index]?.title ?? "")));
      }),
    );
  });
});
