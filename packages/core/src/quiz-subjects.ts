// What a quiz question is about, so one quiz does not ask about the same function twice (changed Dec 2 after manual test).
// The subject is the first name in backticks in the prompt that is not a file path. Pure: no I/O.
import type { QuizItem } from "./ai-schemas.js";

// A span that is a file path: it has a `/` or ends in a source file extension.
const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|json|md)$/i;

/** Text between pairs of backticks, in order. Linear: only `indexOf`. */
function backtickedSpans(text: string): string[] {
  const spans: string[] = [];
  for (let from = 0; ; ) {
    const open = text.indexOf("`", from);
    if (open === -1) return spans;
    const close = text.indexOf("`", open + 1);
    if (close === -1) return spans;
    spans.push(text.slice(open + 1, close));
    from = close + 1;
  }
}

/**
 * The name used to compare subjects: no call parentheses, no `this.` prefix, lower-cased. A `Class.` prefix is kept
 * (changed Dec 2 after review), so `Todo.save` and `User.save` are different subjects while `this.save` and `save()` are `save`.
 * Nothing is split at a dot, so a module name such as `socket.io` stays whole.
 */
export function normalizeSubject(name: string): string {
  let text = name.trim();
  const paren = text.indexOf("(");
  if (paren > 0) text = text.slice(0, paren).trim();
  if (text.toLowerCase().startsWith("this.")) text = text.slice("this.".length);
  return text.trim().toLowerCase();
}

/** The subject of a question, or undefined when its prompt names no function, class, export or module (only file paths). */
export function subjectOf(item: Pick<QuizItem, "prompt">): string | undefined {
  for (const span of backtickedSpans(item.prompt)) {
    const text = span.trim();
    if (text === "" || text.includes("/") || FILE_EXTENSION.test(text)) continue;
    const subject = normalizeSubject(text);
    if (subject !== "") return subject;
  }
  return undefined;
}

/** `concept|subject` for a question, or undefined when it has no subject (such a question is never dropped as a repeat). */
export function subjectKey(item: Pick<QuizItem, "prompt" | "concept">): string | undefined {
  const subject = subjectOf(item);
  return subject === undefined ? undefined : `${item.concept}|${subject}`;
}

/** Keeps the first question of every (concept, subject) pair. Questions without a subject are all kept. */
export function dropRepeatedSubjects<T extends Pick<QuizItem, "prompt" | "concept">>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const item of items) {
    const key = subjectKey(item);
    if (key !== undefined) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(item);
  }
  return kept;
}
