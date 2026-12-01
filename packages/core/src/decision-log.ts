// The DECISIONS.md format: parse a log, render an entry, and compare logs between syncs (Task 13).
// Pure and never throws on data. Used by `seance sync`, `seance quiz`, the hosted API and the AI prompt.
import { z } from "zod";
import { toPlainText } from "./terminal-text.js";
import { contentHash } from "./write-plan.js";

export const DECISIONS_PATH = "DECISIONS.md";

export const DECISION_LIMITS = {
  maxFileBytes: 262_144, // callers read the file with at most this many bytes
  maxEntries: 200, // the last ones are kept
  maxTitleChars: 200,
  maxFieldChars: 1_000,
  maxPromptChars: 4_096,
} as const;

export const DECISION_FIELDS = ["built", "stuck", "options", "chose", "why", "openQuestions"] as const;
export type DecisionField = (typeof DECISION_FIELDS)[number];

export const DECISION_LABELS: Record<DecisionField, string> = {
  built: "Built",
  stuck: "Stuck",
  options: "Options",
  chose: "Chose",
  why: "Why",
  openQuestions: "Open questions",
};

export interface DecisionEntry {
  date: string; // "YYYY-MM-DD", shape only
  task: string; // "13", "3a", "13.2"
  title: string;
  fields: Partial<Record<DecisionField, string>>; // each one line, trimmed, non-empty
  line: number; // 1-based line of the heading in the parsed text
}

/** `entries` holds the last 200 entries in file order; `total` counts every entry heading. */
export interface DecisionLog {
  entries: DecisionEntry[];
  total: number;
}

// ---------------------------------------------------------------------------
// Cleaning text to one line
// ---------------------------------------------------------------------------

// Control characters and the line and paragraph separators.
const LINE_BREAKERS = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

function cutChars(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
}

/** One line: control characters become spaces, whitespace runs collapse, the text is trimmed and cut. */
function cleanLine(text: string, max: number): string {
  return cutChars(text.replace(LINE_BREAKERS, " ").replace(/\s+/g, " ").trim(), max).trimEnd();
}

/** Removes `<!--` and `-->` until none is left, so a rendered entry cannot open or close a comment. */
function stripCommentMarkers(text: string): string {
  let result = text;
  for (;;) {
    const next = result.split("<!--").join("").split("-->").join("");
    if (next === result) return result;
    result = next;
  }
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const HEADING = /^## (\d{4}-\d{2}-\d{2}) Task ([A-Za-z0-9][A-Za-z0-9._-]{0,19}): ([\s\S]*)$/;
// Up to the colon only; the value is the rest of the line (so a value that starts with `**` keeps it).
const FIELD_START = /^[-*]\s+(\*\*)?(built|stuck|options|chose|why|open questions)(?:\*\*)?\s*:/i;

const FIELD_BY_LABEL: Record<string, DecisionField> = {
  built: "built",
  stuck: "stuck",
  options: "options",
  chose: "chose",
  why: "why",
  "open questions": "openQuestions",
};

interface RawEntry {
  date: string;
  task: string;
  title: string;
  line: number;
  fields: Partial<Record<DecisionField, string[]>>;
}

/** Up to 3 leading spaces, then three backticks or three tildes: the fence marker, or undefined. */
function fenceMarker(line: string): string | undefined {
  let at = 0;
  while (at < 3 && line[at] === " ") at += 1;
  const marker = line.slice(at, at + 3);
  return marker === "```" || marker === "~~~" ? marker : undefined;
}

/**
 * Reads the entries of a DECISIONS.md text. One pass over the lines, never throws.
 * Lines inside HTML comments and fenced code blocks are ignored; any other line outside an entry is ignored.
 */
export function parseDecisionLog(text: string): DecisionLog {
  const lines = String(text).split(/\r\n|\n|\r/);
  const raws: RawEntry[] = [];
  let total = 0; // every heading with a title, also those cut by the entry cap
  let current: RawEntry | undefined; // the entry being read; undefined outside an entry
  let field: string[] | undefined; // the value being collected, if any
  let inComment = false; // inside an HTML comment that spans lines
  let fence: string | undefined; // the marker of the open code fence, if any

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (inComment) {
      if (line.includes("-->")) inComment = false;
      field = undefined;
      continue;
    }
    if (fence !== undefined) {
      if (fenceMarker(line) === fence) fence = undefined;
      field = undefined;
      continue;
    }
    const opening = fenceMarker(line);
    if (opening !== undefined) {
      fence = opening;
      field = undefined;
      continue;
    }
    const trimmed = line.trimStart();
    if (trimmed.startsWith("<!--")) {
      if (!trimmed.includes("-->", 4)) inComment = true;
      field = undefined;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading !== null) {
      const title = cleanLine(heading[3] ?? "", DECISION_LIMITS.maxTitleChars);
      if (title !== "") {
        total += 1;
        current = { date: heading[1] ?? "", task: heading[2] ?? "", title, line: index + 1, fields: {} };
        raws.push(current);
        field = undefined;
        continue;
      }
    }
    if (line.startsWith("#")) {
      current = undefined; // another heading ends the entry
      field = undefined;
      continue;
    }
    if (current === undefined) continue;

    const start = FIELD_START.exec(line);
    if (start !== null) {
      const key = FIELD_BY_LABEL[(start[2] ?? "").toLowerCase()];
      let value = line.slice(start[0].length);
      if (start[1] !== undefined && value.trimStart().startsWith("**")) value = value.trimStart().slice(2); // `- **Why:** x`
      if (key === undefined || current.fields[key] !== undefined) {
        field = undefined; // a repeated label keeps the first value
      } else {
        field = [value];
        current.fields[key] = field;
      }
      continue;
    }
    if (field !== undefined && line.trim() !== "" && (line.startsWith("  ") || line.startsWith("\t"))) {
      field.push(line.trim());
      continue;
    }
    field = undefined;
  }

  const entries = raws.slice(-DECISION_LIMITS.maxEntries).map((raw): DecisionEntry => {
    const fields: Partial<Record<DecisionField, string>> = {};
    for (const key of DECISION_FIELDS) {
      const parts = raw.fields[key];
      if (parts === undefined) continue;
      const value = cleanLine(parts.join(" "), DECISION_LIMITS.maxFieldChars);
      if (value !== "") fields[key] = value;
    }
    return { date: raw.date, task: raw.task, title: raw.title, fields, line: raw.line };
  });
  return { entries, total };
}

/** The last entry by position (not by date). */
export function latestDecision(log: DecisionLog): DecisionEntry | undefined {
  return log.entries.at(-1);
}

/** `none` (any case, with or without a full stop) says there is nothing, so it does not count as a value. */
function isNone(value: string): boolean {
  return /^none\.?$/i.test(value.trim());
}

/** True when the entry says what was chosen and why (both present and not `none`). */
export function hasChoice(entry: DecisionEntry): boolean {
  const { chose, why } = entry.fields;
  return chose !== undefined && why !== undefined && !isNone(chose) && !isNone(why);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** The heading and the six bullets of an entry, one line each, ending with a line break. */
export function renderDecisionEntry(entry: Omit<DecisionEntry, "line">): string {
  const title = cleanLine(stripCommentMarkers(entry.title), DECISION_LIMITS.maxTitleChars);
  const lines = [`## ${entry.date} Task ${entry.task}: ${title === "" ? "untitled" : title}`];
  for (const key of DECISION_FIELDS) {
    const raw = entry.fields[key];
    const value = raw === undefined ? "" : cleanLine(stripCommentMarkers(raw), DECISION_LIMITS.maxFieldChars);
    lines.push(`- ${DECISION_LABELS[key]}: ${value === "" ? "none" : value}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The only form of an entry an AI prompt may contain: plain text, line breaks kept, at most 4 096 characters. */
export function decisionPromptText(entry: DecisionEntry): string {
  return stripCommentMarkers(toPlainText(renderDecisionEntry(entry), { keepNewlines: true, maxChars: DECISION_LIMITS.maxPromptChars }));
}

/** A short hash of the heading (date, task, title). Used to notice that the latest entry changed. */
export function decisionKey(entry: DecisionEntry): string {
  return contentHash(`${entry.date} Task ${entry.task}: ${entry.title}`);
}

// ---------------------------------------------------------------------------
// What `seance sync` remembers between runs
// ---------------------------------------------------------------------------

export const DecisionLogStateSchema = z.object({
  count: z.int().min(0).max(1_000_000),
  latestKey: z.string().regex(/^fnv1a32:[0-9a-f]{8}$/).nullable(),
});
export type DecisionLogState = { count: number; latestKey: string | null };

export function decisionLogState(log: DecisionLog): DecisionLogState {
  const latest = latestDecision(log);
  return { count: log.total, latestKey: latest === undefined ? null : decisionKey(latest) };
}

export type DecisionCompare = "baseline" | "new-entry" | "no-new-entry";

/** `baseline` without a stored state; `new-entry` when the count grew or the latest heading changed. */
export function compareDecisionLog(stored: DecisionLogState | undefined, log: DecisionLog): DecisionCompare {
  if (stored === undefined) return "baseline";
  if (log.total > stored.count) return "new-entry";
  const latest = latestDecision(log);
  if (latest !== undefined && decisionKey(latest) !== stored.latestKey) return "new-entry";
  return "no-new-entry";
}

/** What `seance sync` found when it tried to read DECISIONS.md. */
export type DecisionRead = { type: "missing" } | { type: "other" } | { type: "file"; text: string };

export const DECISION_LINES = {
  missing: "DECISIONS.md not found; run seance init to create it",
  other: "DECISIONS.md skipped (not a regular UTF-8 file under 256 KB)",
  none: "no new entry in DECISIONS.md since the last sync; the agent should add one after each task",
} as const;

/**
 * The decision check of `seance sync`: the one line to print (without the `seance sync: ` prefix) and the state to store.
 * `next` undefined means keep the stored value. `stored` is the raw `decisionLog` of the state file; a bad value is a baseline.
 */
export function decisionCheck(read: DecisionRead, stored: unknown): { line?: string; next?: DecisionLogState } {
  if (read.type === "missing") return { line: DECISION_LINES.missing, next: { count: 0, latestKey: null } };
  if (read.type === "other") return { line: DECISION_LINES.other };
  const log = parseDecisionLog(read.text);
  const parsed = DecisionLogStateSchema.safeParse(stored);
  const next = decisionLogState(log);
  if (compareDecisionLog(parsed.success ? parsed.data : undefined, log) === "no-new-entry") return { line: DECISION_LINES.none, next };
  return { next };
}
