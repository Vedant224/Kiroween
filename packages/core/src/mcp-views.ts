// What the three read-only MCP tools return (Task 11): project context, due review cards and recent decisions.
// Pure: they take data the CLI already read and give back a reply. Every string goes through toPlainText and every
// list is cut to fit the 64 KB result cap. A card's answer, rubric and model answer are never copied.
import type { DecisionLog } from "./decision-log.js";
import { DECISION_FIELDS } from "./decision-log.js";
import { MCP_LIMITS, capJsonText, fitList, isSafeRelativePath, replyFromJson, toolText, type ToolReply } from "./mcp-tools.js";
import { dueCards, nextDueDate } from "./quiz-cards.js";
import type { SeanceState } from "./seance-state.js";
import type { Card } from "./sm2.js";
import { toPlainText } from "./terminal-text.js";

const MAX_SUMMARY_LINES = 12;
const MAX_SUMMARY_LINE_CHARS = 300;
const DUE_HINT = "Run seance review in a terminal to review these cards.";

function safePaths(paths: readonly string[]): string[] {
  return paths.filter(isSafeRelativePath).map((path) => toPlainText(path));
}

/**
 * The reply of `get_project_context`. `projectText` is undefined when PROJECT.md is missing or unreadable. `state` is undefined when
 * `.seance/state.json` is invalid: then only the PROJECT.md text is returned. `summary` are the `formatMapSummary` lines of the pending quiz files.
 */
export function projectContextView(input: { projectText: string | undefined; state: SeanceState | undefined; summary: readonly string[]; today: string }): ToolReply {
  const project =
    input.projectText === undefined ? null : capJsonText(toPlainText(input.projectText, { keepNewlines: true }), MCP_LIMITS.maxProjectBytes);
  const base = {
    project,
    ...(project === null ? { note: "PROJECT.md is missing or is not a UTF-8 text file; run seance init" } : {}),
  };
  if (input.state === undefined) return toolText({ ...base, state: "invalid" });
  const state = input.state;
  const pending = state.pendingQuiz;
  const files = pending === undefined ? [] : safePaths(pending.files);
  const { due, invalid } = dueCards(state.cards as Record<string, Card>, input.today, Infinity);
  const next = nextDueDate(state.cards as Record<string, Card>);
  return toolText({
    ...base,
    state: "ok",
    lastSync: state.lastSync === undefined ? null : toPlainText(state.lastSync.at),
    pendingQuiz:
      pending === undefined
        ? null
        : { createdAt: toPlainText(pending.createdAt), files: files.slice(0, MCP_LIMITS.maxSummaryPaths), filesTruncated: files.length > MCP_LIMITS.maxSummaryPaths },
    summary: input.summary.slice(0, MAX_SUMMARY_LINES).map((line) => toPlainText(line, { maxChars: MAX_SUMMARY_LINE_CHARS })),
    cards: { total: Object.keys(state.cards).length - invalid, due: due.length, nextReview: next === undefined ? null : next },
  });
}

/** The reply of `get_due_reviews`: up to 20 due cards, oldest first, cut further to fit 64 KB. */
export function dueReviewsView(cards: Readonly<Record<string, Card>>, today: string): ToolReply {
  const { due, invalid } = dueCards(cards, today, Infinity);
  const next = nextDueDate(cards);
  const shown = due.slice(0, MCP_LIMITS.maxDue).map(({ key, card }) => {
    const question = card.question;
    const path = question.source?.path;
    return {
      key: toPlainText(key),
      concept: toPlainText(card.concept),
      kind: question.kind === "explain" ? "explain" : "choice",
      path: path !== undefined && isSafeRelativePath(path) ? toPlainText(path) : null,
      prompt: toPlainText(question.prompt, { keepNewlines: true }),
      // Numbered from 1 like the quiz tools (changed Dec 2 after manual test), so an agent never shows or counts a 0-based list.
      choices: question.kind === "explain" ? null : question.choices.map((choice, index) => ({ number: index + 1, text: toPlainText(choice) })),
      addedAt: toPlainText(card.addedAt),
      dueAt: toPlainText(card.dueAt),
      reviews: card.reviews,
    };
  });
  const dropped = due.length > shown.length;
  const text = fitList(
    (items, cut) => ({ today: toPlainText(today), due: items, truncated: cut || dropped, invalid, nextReview: next === undefined ? null : next, hint: DUE_HINT }),
    shown,
    MCP_LIMITS.maxOutputBytes,
  );
  return replyFromJson(text);
}

/**
 * The reply of `get_decisions`: the last `count` entries (default 3, 1 to 10), newest first, missing fields as null.
 * `log` is undefined when DECISIONS.md is missing or unreadable.
 */
export function decisionsView(log: DecisionLog | undefined, count: number = MCP_LIMITS.defaultDecisions): ToolReply {
  const wanted = Math.min(MCP_LIMITS.maxDecisions, Math.max(1, Math.trunc(Number.isFinite(count) ? count : MCP_LIMITS.defaultDecisions)));
  const entries = (log?.entries ?? []).slice(-wanted).reverse();
  const shown = entries.map((entry) => ({
    date: toPlainText(entry.date),
    task: toPlainText(entry.task),
    title: toPlainText(entry.title),
    ...Object.fromEntries(
      DECISION_FIELDS.map((field) => {
        const value = entry.fields[field];
        return [field, value === undefined ? null : toPlainText(value, { keepNewlines: true })];
      }),
    ),
  }));
  const note = log === undefined ? "DECISIONS.md is missing or is not a UTF-8 text file; run seance init" : shown.length === 0 ? "no decisions are logged yet" : undefined;
  const text = fitList(
    (items, cut) => ({ total: log?.total ?? 0, entries: items, truncated: cut, ...(note === undefined ? {} : { note }) }),
    shown,
    MCP_LIMITS.maxOutputBytes,
  );
  return replyFromJson(text);
}
