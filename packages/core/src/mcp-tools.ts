// The shared pieces of the Seance MCP server (Task 11): limits, tool names, strict input schemas, fixed error texts
// and helpers that keep every tool result within its byte cap. Pure: no I/O.
import { z } from "zod";
import { AI_LIMITS } from "./ai-schemas.js";

export const MCP_LIMITS = {
  maxOutputBytes: 65_536,
  maxProjectBytes: 32_768,
  maxProjectReadBytes: 1_048_576,
  maxSessions: 4,
  sessionIdleMs: 3_600_000,
  maxDue: 20,
  defaultDecisions: 3,
  maxDecisions: 10,
  maxQuestionIdChars: 200,
  maxChoiceNumber: 10,
  maxChoiceTextChars: 500,
  maxToolInputElements: 64,
  maxSummaryPaths: 20,
} as const;

export const MCP_TOOL_NAMES = ["get_project_context", "get_due_reviews", "get_decisions", "start_quiz", "submit_answer"] as const;
export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export type McpErrorCode = "invalid-input" | "state-invalid" | "unknown-quiz" | "wrong-question" | "bad-answer" | "output-too-large" | "internal";
export type ToolReply = { ok: true; text: string } | { ok: false; code: McpErrorCode; text: string };

/** Quiz ids are `mq_` plus 16 lowercase hex characters. */
export const QUIZ_ID_PATTERN = /^mq_[0-9a-f]{16}$/;

// Strict objects: an unknown key fails the call.
export const EmptyInputSchema = z.strictObject({});
export const GetDecisionsInputSchema = z.strictObject({ count: z.int().min(1).max(MCP_LIMITS.maxDecisions).optional() });
export const SubmitAnswerInputSchema = z.strictObject({
  quizId: z.string().regex(QUIZ_ID_PATTERN),
  questionId: z.string().min(1).max(MCP_LIMITS.maxQuestionIdChars),
  // `choiceNumber` is the 1-based number the user saw next to the choice (changed Dec 2 after manual test: it was a 0-based `choiceIndex`).
  choiceNumber: z.int().min(1).max(MCP_LIMITS.maxChoiceNumber).optional(),
  choiceText: z.string().min(1).max(MCP_LIMITS.maxChoiceTextChars).optional(),
  text: z.string().max(AI_LIMITS.maxAnswerChars).optional(),
});

export const MCP_INPUT_SCHEMAS = {
  get_project_context: EmptyInputSchema,
  get_due_reviews: EmptyInputSchema,
  get_decisions: GetDecisionsInputSchema,
  start_quiz: EmptyInputSchema,
  submit_answer: SubmitAnswerInputSchema,
} as const;

/** The fixed error texts. `<currentId>` in `wrong-question` is replaced by `mcpError`. */
export const MCP_ERRORS: Record<McpErrorCode, string> = {
  "invalid-input": "seance: invalid input; send exactly one of choiceNumber (the 1-based number the user saw), choiceText (the exact choice text) or text (explain questions); choiceIndex is no longer accepted",
  "state-invalid": "seance: .seance/state.json is invalid; fix or delete it",
  "unknown-quiz": "seance: quiz not found or expired; call start_quiz",
  "wrong-question": "seance: answer question <currentId> first",
  "bad-answer": "seance: use choiceNumber (1 to the number of choices) or choiceText (exact text of one choice) for a choice question and text for an explain question",
  "output-too-large": "seance: result too large",
  internal: "seance: internal error",
};

const ID_IN_ERROR_CHARS = 200;

/** An error reply with its fixed text. The question id (from our own quiz, still cleaned) is only used by `wrong-question`. */
export function mcpError(code: McpErrorCode, currentId?: string): ToolReply {
  let text = MCP_ERRORS[code];
  if (code === "wrong-question") {
    const id = Array.from(String(currentId ?? "").replace(/[^\x20-\x7e]/g, " ")).slice(0, ID_IN_ERROR_CHARS).join("");
    text = text.replace("<currentId>", id);
  }
  return { ok: false, code, text };
}

/**
 * True for a path that stays inside the project: POSIX separators, no `..` or `.` segment, no empty segment, not absolute,
 * no drive letter or NUL. Paths from git, the state file or the map are checked before they reach a tool result.
 */
export function isSafeRelativePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes(":") || path.includes("\0")) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const encoder = new TextEncoder();

function utf8Bytes(text: string): number {
  return encoder.encode(text).length;
}

/**
 * The JSON of `build(prefix, truncated)` for the longest prefix of `items` whose JSON is at most `maxBytes` (UTF-8).
 * `truncated` is true when an item was dropped. If even the empty list does not fit, the empty-list JSON is returned
 * and the caller (`toolText`) rejects it.
 */
export function fitList<T>(build: (items: T[], truncated: boolean) => unknown, items: readonly T[], maxBytes: number): string {
  const json = (count: number): string => JSON.stringify(build(items.slice(0, count), count < items.length)) ?? "null";
  for (let count = items.length; count > 0; count -= 1) {
    const text = json(count);
    if (utf8Bytes(text) <= maxBytes) return text;
  }
  return json(0);
}

/** Bytes that one UTF-16 unit or code point takes inside a JSON string (without the quotes). */
function jsonBytes(codePoint: number): number {
  if (codePoint === 0x22 || codePoint === 0x5c) return 2;
  if (codePoint < 0x20) return codePoint === 0x08 || codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0c || codePoint === 0x0d ? 2 : 6;
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return 6; // a lone surrogate is written as \udXXX
  return codePoint < 0x10000 ? 3 : 4;
}

/**
 * Cuts `text` at a code point boundary so that `JSON.stringify(result.text)` is at most `maxBytes` UTF-8 bytes
 * (quotes and escapes counted). The result is a prefix of the input.
 */
export function capJsonText(text: string, maxBytes: number): { text: string; truncated: boolean } {
  let bytes = 2; // the two quotes
  let end = 0;
  while (end < text.length) {
    const codePoint = text.codePointAt(end) ?? 0;
    const size = jsonBytes(codePoint);
    if (bytes + size > maxBytes) return { text: text.slice(0, end), truncated: true };
    bytes += size;
    end += codePoint > 0xffff ? 2 : 1;
  }
  return { text, truncated: false };
}

/** A reply holding this JSON text, or `output-too-large` when it is over 64 KB. */
export function replyFromJson(text: string): ToolReply {
  if (utf8Bytes(text) > MCP_LIMITS.maxOutputBytes) return mcpError("output-too-large");
  return { ok: true, text };
}

/** The JSON reply for a value, or `output-too-large` when it is over 64 KB (or cannot be written as JSON). */
export function toolText(value: unknown): ToolReply {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return mcpError("internal");
  }
  return text === undefined ? mcpError("internal") : replyFromJson(text);
}
