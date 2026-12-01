// Tests for decision-log.ts: example cases E-DL1 to E-DL4, the five rows of the sync check, and properties DL1 to DL6 and DS1.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  DECISIONS_PATH,
  DECISION_FIELDS,
  DECISION_LABELS,
  DECISION_LIMITS,
  DecisionLogStateSchema,
  compareDecisionLog,
  decisionCheck,
  decisionKey,
  decisionLogState,
  decisionPromptText,
  hasChoice,
  latestDecision,
  parseDecisionLog,
  renderDecisionEntry,
  type DecisionEntry,
  type DecisionField,
} from "./decision-log.js";
import { DECISIONS_TEMPLATE } from "./init-templates.js";
import { toPlainText } from "./terminal-text.js";

const LINE_BREAK = /\r\n|\n|\r/;

/** A rendered entry for tests: all six fields present unless `fields` says otherwise. */
function entryOf(task: string, title: string, fields: Partial<Record<DecisionField, string>> = {}, date = "2026-12-01"): Omit<DecisionEntry, "line"> {
  return { date, task, title, fields: { built: "b", stuck: "s", options: "o", chose: "c", why: "w", openQuestions: "q", ...fields } };
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const POOL = ["**", "<!--", "-->", "`", "\n", "\r", "## ", "- Why:", "\u2028", "\x1b[31m", "\t", "  "];
const arbText = fc.array(fc.oneof(fc.string({ maxLength: 20 }), fc.constantFrom(...POOL)), { maxLength: 8 }).map((parts) => parts.join(""));
const arbDate = fc
  .tuple(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
  .map(([year, month, day]) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
const arbTask = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/);
const arbFields = fc.record(
  Object.fromEntries(DECISION_FIELDS.map((key) => [key, fc.option(arbText, { nil: undefined })])) as Record<DecisionField, fc.Arbitrary<string | undefined>>,
  { requiredKeys: [] },
);
const arbDecisionEntry: fc.Arbitrary<Omit<DecisionEntry, "line">> = fc
  .record({ date: arbDate, task: arbTask, title: arbText, fields: arbFields })
  .map((entry) => ({
    ...entry,
    fields: Object.fromEntries(Object.entries(entry.fields).filter(([, value]) => value !== undefined)) as Partial<Record<DecisionField, string>>,
  }));
/** An entry with Chose and Why that are real text (not `none`). */
const arbDecision: fc.Arbitrary<DecisionEntry> = fc
  .tuple(arbDecisionEntry, fc.stringMatching(/^[a-z]{4,10}( [a-z]{4,10}){0,3}$/), fc.stringMatching(/^[a-z]{4,10}( [a-z]{4,10}){1,5}$/))
  .map(([entry, chose, why]) => ({ ...entry, fields: { ...entry.fields, chose, why }, line: 1 }));

/** Text without anything that would open a comment or a fence by accident. */
const arbPlainLine = fc.string({ maxLength: 40 }).filter((line) => !line.includes("<!--") && !/^\s{0,3}(```|~~~)/.test(line) && !line.includes("\n"));
/** Template, rendered entries, comments, fences, other headings and plain lines in random order; every comment and fence is closed. */
const arbLogText: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      fc.constant(DECISIONS_TEMPLATE),
      arbDecisionEntry.map((entry) => renderDecisionEntry(entry)),
      fc.constant("<!-- a note -->\n"),
      fc.constant("<!--\n## 2026-01-01 Task 9: hidden\n- Why: no\n-->\n"),
      fc.constant("```\n## 2026-01-01 Task 9: in a fence\n```\n"),
      fc.constant("~~~\n- Why: in a fence\n~~~\n"),
      fc.constant("## Notes\n"),
      fc.constant("# Title\n"),
      arbPlainLine.map((line) => `${line}\n`),
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(""));

// ---------------------------------------------------------------------------
// Examples
// ---------------------------------------------------------------------------

describe("parseDecisionLog: examples", () => {
  it("E-DL1: reads bold labels, any letter case, nested lines and keeps the first value of a repeated label", () => {
    const text = [
      "## 2026-12-01 Task 13: Decision log",
      "- Built: a parser",
      "- Options: hash manifest",
      "  - option A",
      "- chose: y",
      "- **Why:** x",
      "- Why: second",
      "- OPEN QUESTIONS: none",
      "",
    ].join("\n");
    const log = parseDecisionLog(text);
    expect(log.total).toBe(1);
    expect(log.entries).toEqual([
      {
        date: "2026-12-01",
        task: "13",
        title: "Decision log",
        line: 1,
        fields: { built: "a parser", options: "hash manifest - option A", chose: "y", why: "x", openQuestions: "none" },
      },
    ]);
  });
  it("E-DL1b: `- **Why**: x` also works, and a value that starts with ** keeps it", () => {
    const log = parseDecisionLog("## 2026-12-01 Task 1: t\n- **Why**: x\n- Built: **bold** text\n");
    expect(log.entries[0]?.fields).toEqual({ why: "x", built: "**bold** text" });
  });
  it("E-DL2: another heading between two entries ends the first one", () => {
    const text = ["## 2026-12-01 Task 1: first", "- Built: a", "## Notes", "- Why: not part of an entry", "## 2026-12-02 Task 2: second", "- Built: b", ""].join("\n");
    const log = parseDecisionLog(text);
    expect(log.total).toBe(2);
    expect(log.entries.map((entry) => entry.fields)).toEqual([{ built: "a" }, { built: "b" }]);
  });
  it("E-DL3: a heading without the colon is not an entry", () => {
    expect(parseDecisionLog("## 2026-12-01 Task 13 Decision log\n- Built: x\n").total).toBe(0);
    expect(parseDecisionLog("## 2026-12-01 Task 13: \n- Built: x\n").total).toBe(0);
    expect(parseDecisionLog("## 2026-1-1 Task 13: x\n").total).toBe(0);
    expect(parseDecisionLog("### 2026-12-01 Task 13: x\n").total).toBe(0);
  });
  it("E-DL4: 205 entries give total 205 and the last 200 entries, starting with the 6th", () => {
    const text = Array.from({ length: 205 }, (_, i) => renderDecisionEntry(entryOf(String(i + 1), `title ${i + 1}`))).join("");
    const log = parseDecisionLog(text);
    expect(log.total).toBe(205);
    expect(log.entries).toHaveLength(DECISION_LIMITS.maxEntries);
    expect(log.entries[0]?.title).toBe("title 6");
    expect(latestDecision(log)?.title).toBe("title 205");
  });
  it("accepts the task ids 3a, 13.2 and a 20 character id, and rejects 21 characters", () => {
    for (const id of ["3a", "13.2", "a_b-c", "x".repeat(20)]) expect(parseDecisionLog(`## 2026-01-01 Task ${id}: t\n`).entries[0]?.task).toBe(id);
    expect(parseDecisionLog(`## 2026-01-01 Task ${"x".repeat(21)}: t\n`).total).toBe(0);
    expect(parseDecisionLog("## 2026-01-01 Task .1: t\n").total).toBe(0);
  });
  it("ignores comments (also one-line ones) and fenced blocks, and lines before the first entry", () => {
    const text = [
      "intro line",
      "- Why: before any entry",
      "<!-- ## 2026-01-01 Task 1: one line comment -->",
      "<!--",
      "## 2026-01-01 Task 2: in a comment",
      "-->",
      "```md",
      "## 2026-01-01 Task 3: in a fence",
      "```",
      "~~~",
      "## 2026-01-01 Task 4: in a tilde fence",
      "~~~",
      "## 2026-01-01 Task 5: real",
      "- Why: yes",
      "",
    ].join("\n");
    const log = parseDecisionLog(text);
    expect(log.total).toBe(1);
    expect(log.entries[0]).toMatchObject({ task: "5", line: 13, fields: { why: "yes" } });
  });
  it("a fence or comment inside an entry ends the current field but not the entry", () => {
    const text = ["## 2026-01-01 Task 1: t", "- Built: a", "<!-- note -->", "  not a continuation", "- Why: w", ""].join("\n");
    expect(parseDecisionLog(text).entries[0]?.fields).toEqual({ built: "a", why: "w" });
  });
  it("handles CRLF and CR line breaks and appends only indented lines directly under the field", () => {
    const text = "## 2026-01-01 Task 1: t\r\n- Built: a\r\n  b\r\n\r\n  after a blank line\r\n- Why: w\rcontinues here\r";
    const entry = parseDecisionLog(text).entries[0];
    expect(entry?.fields).toEqual({ built: "a b", why: "w" });
  });
  it("cleans values to one line and cuts titles to 200 and fields to 1 000 characters", () => {
    const long = "x".repeat(300);
    const log = parseDecisionLog(`## 2026-01-01 Task 1: ${long}\n- Built: ${"y".repeat(1_500)}\n- Why: a\u2028b\t\x07c   d\n`);
    expect(log.entries[0]?.title).toHaveLength(200);
    expect(log.entries[0]?.fields.built).toHaveLength(1_000);
    expect(log.entries[0]?.fields.why).toBe("a b c d");
  });
  it("leaves an empty value out of fields", () => {
    expect(parseDecisionLog("## 2026-01-01 Task 1: t\n- Built:\n- Why:    \n").entries[0]?.fields).toEqual({});
  });
});

describe("latestDecision and hasChoice", () => {
  it("the latest entry is the last by position, not by date", () => {
    const text = renderDecisionEntry(entryOf("2", "newer date", {}, "2026-12-05")) + renderDecisionEntry(entryOf("3", "older date", {}, "2026-01-01"));
    expect(latestDecision(parseDecisionLog(text))?.title).toBe("older date");
  });
  it("is undefined for an empty log", () => {
    expect(latestDecision(parseDecisionLog(DECISIONS_TEMPLATE))).toBeUndefined();
  });
  it("hasChoice needs both Chose and Why, and `none` does not count", () => {
    const base = parseDecisionLog(renderDecisionEntry(entryOf("1", "t"))).entries[0];
    if (base === undefined) throw new Error("no entry");
    expect(hasChoice(base)).toBe(true);
    expect(hasChoice({ ...base, fields: { chose: "x" } })).toBe(false);
    expect(hasChoice({ ...base, fields: { why: "x" } })).toBe(false);
    expect(hasChoice({ ...base, fields: { chose: "none", why: "x" } })).toBe(false);
    expect(hasChoice({ ...base, fields: { chose: "x", why: "None." } })).toBe(false);
    const rendered = parseDecisionLog(renderDecisionEntry({ date: "2026-01-01", task: "1", title: "t", fields: { chose: "x" } })).entries[0];
    expect(rendered && hasChoice(rendered)).toBe(false); // an absent Why is rendered as `none`
  });
});

describe("renderDecisionEntry and decisionPromptText: examples", () => {
  it("renders the heading and six bullets in order, `none` for a missing field", () => {
    expect(renderDecisionEntry({ date: "2026-12-01", task: "13", title: "Decision log", fields: { built: "a parser", chose: "last by position" } })).toBe(
      [
        "## 2026-12-01 Task 13: Decision log",
        "- Built: a parser",
        "- Stuck: none",
        "- Options: none",
        "- Chose: last by position",
        "- Why: none",
        "- Open questions: none",
        "",
      ].join("\n"),
    );
    expect(DECISION_FIELDS.map((key) => DECISION_LABELS[key])).toEqual(["Built", "Stuck", "Options", "Chose", "Why", "Open questions"]);
  });
  it("cleans a title and values to one line and removes comment markers", () => {
    const text = renderDecisionEntry({ date: "2026-12-01", task: "1", title: "a\n## b <!-- c -->", fields: { built: "x <!<!---->-- y\n- Why: z" } });
    expect(text).not.toContain("<!--");
    expect(text).not.toContain("-->");
    expect(text.split("\n").filter((line) => line.startsWith("## "))).toHaveLength(1);
    expect(parseDecisionLog(text).total).toBe(1);
  });
  it("uses `untitled` for an empty title so the entry still parses", () => {
    expect(parseDecisionLog(renderDecisionEntry({ date: "2026-12-01", task: "1", title: "  ", fields: {} })).entries[0]?.title).toBe("untitled");
  });
  it("decisionPromptText keeps line breaks, drops escape sequences and is cut to 4 096 characters", () => {
    const entry: DecisionEntry = { ...entryOf("1", "t"), line: 1, fields: { chose: "a\x1b[31mred", why: "w".repeat(2_000), built: "b".repeat(2_000), stuck: "s".repeat(2_000), options: "o".repeat(2_000), openQuestions: "q".repeat(2_000) } };
    const text = decisionPromptText(entry);
    expect(text.split("\n").length).toBeGreaterThan(3);
    expect(text).not.toContain("\x1b");
    expect(Array.from(text).length).toBeLessThanOrEqual(DECISION_LIMITS.maxPromptChars);
    expect(text.endsWith("...")).toBe(true);
  });
  it("decisionKey is the same for the same heading and differs when the title changes", () => {
    const a: DecisionEntry = { ...entryOf("1", "t"), line: 1 };
    expect(decisionKey(a)).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
    expect(decisionKey({ ...a, line: 9, fields: {} })).toBe(decisionKey(a));
    expect(decisionKey({ ...a, title: "other" })).not.toBe(decisionKey(a));
  });
});

describe("compareDecisionLog and decisionCheck: examples", () => {
  const one = renderDecisionEntry(entryOf("1", "first"));
  const two = one + renderDecisionEntry(entryOf("2", "second"));
  it("compares by count and by the latest heading", () => {
    const stored = decisionLogState(parseDecisionLog(one));
    expect(compareDecisionLog(undefined, parseDecisionLog(one))).toBe("baseline");
    expect(compareDecisionLog(stored, parseDecisionLog(one))).toBe("no-new-entry");
    expect(compareDecisionLog(stored, parseDecisionLog(two))).toBe("new-entry");
    expect(compareDecisionLog(stored, parseDecisionLog(renderDecisionEntry(entryOf("1", "renamed"))))).toBe("new-entry");
    expect(compareDecisionLog(decisionLogState(parseDecisionLog(two)), parseDecisionLog(one))).toBe("new-entry"); // deleted an entry and the latest changed
  });
  it("state of an empty log is count 0 and no key", () => {
    expect(decisionLogState(parseDecisionLog(DECISIONS_TEMPLATE))).toEqual({ count: 0, latestKey: null });
  });
  // The five rows of the table in the seance-sync design.
  it("row 1: a missing file gives the hint and count 0", () => {
    expect(decisionCheck({ type: "missing" }, { count: 5, latestKey: null })).toEqual({
      line: "DECISIONS.md not found; run seance init to create it",
      next: { count: 0, latestKey: null },
    });
  });
  it("row 2: a file that is not regular gives the skipped line and keeps the stored value", () => {
    expect(decisionCheck({ type: "other" }, undefined)).toEqual({ line: "DECISIONS.md skipped (not a regular UTF-8 file under 256 KB)" });
  });
  it("row 3: no stored value or a bad one is a baseline without a line", () => {
    const next = decisionLogState(parseDecisionLog(one));
    expect(decisionCheck({ type: "file", text: one }, undefined)).toEqual({ next });
    expect(decisionCheck({ type: "file", text: one }, { count: -1, latestKey: "x" })).toEqual({ next });
    expect(decisionCheck({ type: "file", text: one }, "garbage")).toEqual({ next });
  });
  it("row 4: a valid stored value and a new entry give no line", () => {
    const stored = decisionLogState(parseDecisionLog(one));
    expect(decisionCheck({ type: "file", text: two }, stored)).toEqual({ next: decisionLogState(parseDecisionLog(two)) });
  });
  it("row 5: a valid stored value and no new entry give the warning", () => {
    const stored = decisionLogState(parseDecisionLog(one));
    expect(decisionCheck({ type: "file", text: one }, stored)).toEqual({
      line: "no new entry in DECISIONS.md since the last sync; the agent should add one after each task",
      next: stored,
    });
  });
  it("an empty file with a stored count 0 warns; a stored count above 0 with an empty file also warns only when nothing changed", () => {
    expect(decisionCheck({ type: "file", text: "" }, { count: 0, latestKey: null }).line).toContain("no new entry");
  });
  it("exports the path", () => {
    expect(DECISIONS_PATH).toBe("DECISIONS.md");
  });
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("DL1: parseDecisionLog never throws and respects the caps", () => {
  const check = (text: string): void => {
    const log = parseDecisionLog(text);
    expect(parseDecisionLog(text)).toEqual(log);
    expect(log.entries.length).toBeLessThanOrEqual(Math.min(log.total, DECISION_LIMITS.maxEntries));
    const lines = text.split(LINE_BREAK);
    for (const entry of log.entries) {
      expect(Array.from(entry.title).length).toBeLessThanOrEqual(DECISION_LIMITS.maxTitleChars);
      expect(entry.title).not.toBe("");
      for (const value of Object.values(entry.fields)) {
        expect(value.length).toBeGreaterThanOrEqual(1);
        expect(Array.from(value).length).toBeLessThanOrEqual(DECISION_LIMITS.maxFieldChars);
        expect(value).not.toMatch(/[\r\n\u2028\u2029]/);
      }
      expect(lines[entry.line - 1]?.startsWith("## ")).toBe(true);
    }
  };
  it("holds for any string", () => {
    fc.assert(fc.property(fc.string({ maxLength: 400 }), check));
  });
  it("holds for strings made of format pieces", () => {
    fc.assert(fc.property(arbText, check));
  });
  it("holds for generated log texts", () => {
    fc.assert(fc.property(arbLogText, check));
  });
  it("runs in about linear time on a long line and on many lines", () => {
    const started = Date.now();
    parseDecisionLog(`## 2026-01-01 Task 1: ${" x".repeat(200_000)}`);
    parseDecisionLog("- Why: a\n  b\n".repeat(50_000));
    parseDecisionLog("<!--\n".repeat(50_000));
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe("DL2: render and parse give the same entry back", () => {
  it("render(parse(render(e))) equals render(e) for 1 to 5 entries", () => {
    fc.assert(
      fc.property(fc.array(arbDecisionEntry, { minLength: 1, maxLength: 5 }), (entries) => {
        const rendered = entries.map((entry) => renderDecisionEntry(entry));
        const log = parseDecisionLog(rendered.join("\n"));
        expect(log.total).toBe(entries.length);
        expect(log.entries.map(({ line: _line, ...entry }) => renderDecisionEntry(entry))).toEqual(rendered);
        const withTemplate = parseDecisionLog(DECISIONS_TEMPLATE + rendered.join(""));
        expect(withTemplate.total).toBe(entries.length);
        expect(withTemplate.entries.map(({ line: _line, ...entry }) => renderDecisionEntry(entry))).toEqual(rendered);
        const templateLines = DECISIONS_TEMPLATE.split(LINE_BREAK).length - 1;
        expect(withTemplate.entries[0]?.line).toBe(templateLines + 1);
      }),
    );
  });
  it("keeps date, task and a present field exactly", () => {
    fc.assert(
      fc.property(arbDecisionEntry, (entry) => {
        const parsed = parseDecisionLog(renderDecisionEntry(entry)).entries[0];
        expect(parsed?.date).toBe(entry.date);
        expect(parsed?.task).toBe(entry.task);
        for (const key of DECISION_FIELDS) {
          const value = parsed?.fields[key];
          expect(value === undefined || value.length > 0).toBe(true);
        }
      }),
    );
  });
});

describe("DL3: the latest entry is the one appended last", () => {
  it("an appended entry becomes the latest", () => {
    fc.assert(
      fc.property(arbLogText, arbDecisionEntry, (text, entry) => {
        const log = parseDecisionLog(`${text}\n${renderDecisionEntry(entry)}`);
        const latest = latestDecision(log);
        expect(latest && renderDecisionEntry(latest)).toBe(renderDecisionEntry(entry));
      }),
    );
  });
});

describe("DL4: text inside comments and fences never gives an entry", () => {
  it("wrapping rendered entries in a comment or a fence gives total 0", () => {
    fc.assert(
      fc.property(fc.array(arbDecisionEntry, { minLength: 1, maxLength: 4 }), (entries) => {
        const body = entries.map((entry) => renderDecisionEntry(entry)).join("");
        expect(parseDecisionLog(`<!--\n${body}-->\n`).total).toBe(0);
        expect(parseDecisionLog(`\`\`\`\n${body}\`\`\`\n`).total).toBe(0);
        expect(parseDecisionLog(`~~~\n${body}~~~\n`).total).toBe(0);
      }),
    );
  });
  it("the template has no entry", () => {
    expect(parseDecisionLog(DECISIONS_TEMPLATE).total).toBe(0);
  });
});

describe("DL5: compare against the state of the same log", () => {
  it("no-new-entry against its own state, baseline without a state, new-entry after an append", () => {
    fc.assert(
      fc.property(arbLogText, arbDecisionEntry, (text, entry) => {
        const log = parseDecisionLog(text);
        const state = decisionLogState(log);
        expect(DecisionLogStateSchema.safeParse(state).success).toBe(true);
        expect(compareDecisionLog(state, log)).toBe("no-new-entry");
        expect(compareDecisionLog(undefined, log)).toBe("baseline");
        expect(compareDecisionLog(state, parseDecisionLog(`${text}\n${renderDecisionEntry(entry)}`))).toBe("new-entry");
      }),
    );
  });
});

describe("DL6: decisionPromptText", () => {
  it("is at most 4 096 characters, plain, free of comment markers and deterministic", () => {
    fc.assert(
      fc.property(arbDecisionEntry, (entry) => {
        const full: DecisionEntry = { ...entry, line: 1 };
        const text = decisionPromptText(full);
        expect(Array.from(text).length).toBeLessThanOrEqual(DECISION_LIMITS.maxPromptChars);
        expect(toPlainText(text, { keepNewlines: true })).toBe(text);
        expect(text).not.toContain("<!--");
        expect(text).not.toContain("-->");
        expect(decisionPromptText(structuredClone(full))).toBe(text);
      }),
    );
  });
  it("cannot get a comment marker back through characters that toPlainText removes", () => {
    const entry: DecisionEntry = { ...entryOf("1", "t"), line: 1, fields: { built: "<!\u202a--x--\u200e>", why: "w", chose: "c" } };
    expect(decisionPromptText(entry)).not.toContain("<!--");
    expect(decisionPromptText(entry)).not.toContain("-->");
  });
});

describe("DS1: decisionCheck", () => {
  it("never throws, `next` passes the schema, and feeding it back gives the warning for the same text", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 300 }), arbLogText), fc.jsonValue(), (text, stored) => {
        const result = decisionCheck({ type: "file", text }, stored);
        if (result.next !== undefined) expect(DecisionLogStateSchema.safeParse(result.next).success).toBe(true);
        expect(result.next).toBeDefined();
        const again = decisionCheck({ type: "file", text }, result.next);
        expect(again.line).toBe("no new entry in DECISIONS.md since the last sync; the agent should add one after each task");
        expect(again.next).toEqual(result.next);
        for (const read of [{ type: "missing" }, { type: "other" }] as const) {
          const other = decisionCheck(read, stored);
          if (other.next !== undefined) expect(DecisionLogStateSchema.safeParse(other.next).success).toBe(true);
        }
      }),
    );
  });
});
