// The `seance init` checklist: the facts an AI agent needs about a project, how complete our knowledge is,
// how free text is cleaned, and the zod schema for the answers. Pure: no prompts, no file access.
import { z } from "zod";

export const CHECKLIST_IDS = [
  "projectName",
  "description",
  "audience",
  "language",
  "framework",
  "packageManager",
  "testRunner",
  "experience",
  "outOfScope",
  "conventions",
] as const;
export type ChecklistId = (typeof CHECKLIST_IDS)[number];

/** Where an answer came from. `undecided` means the user does not know yet (the value is ""). */
export type AnswerSource = "user" | "suggested" | "detected" | "default" | "undecided";
const ANSWER_SOURCES = ["user", "suggested", "detected", "default", "undecided"] as const satisfies readonly AnswerSource[];

export interface Answer {
  value: string; // "" when undecided
  source: AnswerSource;
}

/** A missing id counts as undecided. */
export type InitAnswers = Partial<Record<ChecklistId, Answer>>;

export interface Suggestion {
  value: string;
  label: string;
  reason: string; // one line: why this is a good pick for a beginner
}

export interface ChecklistItem {
  id: ChecklistId;
  question: string;
  required: boolean;
  kind: "text" | "choice";
  maxLength: number; // longest text, in characters (code points)
  choices?: readonly string[]; // allowed values of a choice item
  allowOther?: boolean; // a choice item that also accepts any text up to maxLength (the framework)
  suggestions?: readonly Suggestion[]; // shown after "I don't know, suggest options"; the first one is recommended
  decideLater: boolean; // offers "Decide later" (stored as undecided)
  default?: string; // used by `--yes` when nothing is stored or detected
}

/** The ten items in the order `init` asks them. */
export const CHECKLIST: readonly ChecklistItem[] = [
  {
    id: "projectName",
    question: "Project name?",
    required: true,
    kind: "text",
    maxLength: 80,
    decideLater: false,
  },
  {
    id: "description",
    question: "What does it do, in one sentence?",
    required: true,
    kind: "text",
    maxLength: 200,
    decideLater: true,
  },
  {
    id: "audience",
    question: "Who will use it?",
    required: true,
    kind: "text",
    maxLength: 120,
    decideLater: true,
    suggestions: [
      { value: "Just me, a learning project", label: "Just me, a learning project", reason: "keeps the AI's advice simple: no accounts, no scaling" },
      { value: "Classmates or a bootcamp cohort", label: "Classmates or a bootcamp cohort", reason: "a small group, so setup steps must be easy to follow" },
      { value: "Public users on the web", label: "Public users on the web", reason: "means the AI must care about security and error messages" },
    ],
  },
  {
    id: "language",
    question: "Main language?",
    required: true,
    kind: "choice",
    maxLength: 20,
    choices: ["TypeScript", "JavaScript"],
    decideLater: true,
    suggestions: [
      { value: "TypeScript", label: "TypeScript", reason: "types catch mistakes before you run the code" },
      { value: "JavaScript", label: "JavaScript", reason: "nothing to compile, fewer files" },
    ],
  },
  {
    id: "framework",
    question: "Main framework?",
    required: true,
    kind: "choice",
    maxLength: 60,
    choices: ["Next.js", "React", "Vue", "Svelte", "Express", "Fastify", "Hono", "Node.js CLI"],
    allowOther: true,
    decideLater: true,
    suggestions: [
      { value: "React + Vite (web page)", label: "React + Vite (web page)", reason: "the most common way to build a web page, with many tutorials" },
      { value: "Express (HTTP API)", label: "Express (HTTP API)", reason: "a small, widely used way to build a server" },
      { value: "Node.js CLI", label: "Node.js CLI", reason: "a command line tool needs no browser or server" },
      { value: "None (a plain library)", label: "None (a plain library)", reason: "just functions other code can import" },
    ],
  },
  {
    id: "packageManager",
    question: "Package manager?",
    required: true,
    kind: "choice",
    maxLength: 20,
    choices: ["npm", "pnpm", "yarn", "bun"],
    decideLater: true,
    default: "npm",
    suggestions: [
      { value: "npm", label: "npm", reason: "comes with Node, nothing to install" },
      { value: "pnpm", label: "pnpm", reason: "faster, saves disk space" },
    ],
  },
  {
    id: "testRunner",
    question: "Test runner?",
    required: true,
    kind: "choice",
    maxLength: 20,
    // "mocha" is only here so a detected mocha project passes validation (requirements open question 27).
    choices: ["vitest", "jest", "node:test", "mocha", "none"],
    decideLater: true,
    suggestions: [
      { value: "vitest", label: "vitest", reason: "fast, works with TypeScript and ESM out of the box" },
      { value: "node:test", label: "node:test", reason: "built into Node, no dependency" },
      { value: "jest", label: "jest", reason: "the best known test runner, many examples online" },
    ],
  },
  {
    id: "experience",
    question: "Your coding experience?",
    required: true,
    kind: "choice",
    maxLength: 20,
    choices: ["beginner", "intermediate", "experienced"],
    decideLater: false,
    default: "beginner",
  },
  {
    id: "outOfScope",
    question: "Anything the AI must not build? (optional)",
    required: false,
    kind: "text",
    maxLength: 200,
    decideLater: false,
  },
  {
    id: "conventions",
    question: "Extra rules for the AI? (optional)",
    required: false,
    kind: "text",
    maxLength: 200,
    decideLater: false,
  },
];

export interface ChecklistResult {
  percent: number; // integer 0..100
  complete: boolean; // every required item answered (which is the same as percent >= 90)
  missingRequired: ChecklistId[]; // required items not answered, in CHECKLIST order
  undecided: ChecklistId[]; // the items to list as "Not decided yet": the required ones not answered
}

function isAnswered(answers: InitAnswers, id: ChecklistId): boolean {
  const answer = answers[id];
  return answer !== undefined && answer.source !== "undecided";
}

/**
 * Counts what we know. Required items share 90 points and optional items share 10, so the result is at least 90
 * exactly when every required item is answered. The sum is done in whole numbers to avoid rounding surprises.
 */
export function evaluateChecklist(answers: InitAnswers): ChecklistResult {
  const required = CHECKLIST.filter((item) => item.required);
  const optional = CHECKLIST.filter((item) => !item.required);
  const requiredDone = required.filter((item) => isAnswered(answers, item.id)).length;
  const optionalDone = optional.filter((item) => isAnswered(answers, item.id)).length;
  // 90 * requiredDone / required.length + 10 * optionalDone / optional.length, over one common denominator.
  const percent = Math.floor(
    (90 * requiredDone * optional.length + 10 * optionalDone * required.length) / (required.length * optional.length),
  );
  const missingRequired = required.filter((item) => !isAnswered(answers, item.id)).map((item) => item.id);
  return { percent, complete: missingRequired.length === 0, missingRequired, undecided: [...missingRequired] };
}

// Control characters and line separators (C0, DEL, C1, U+2028, U+2029).
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const HAS_CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/**
 * Makes free text safe to put into Markdown: control characters and line breaks become spaces, comment markers
 * (`<!--`, `-->`) are removed until none are left, whitespace is collapsed, then the text is cut to `maxLength`
 * characters (code points, so an emoji is never split). Cleaning twice gives the same text.
 */
export function cleanAnswerText(text: string, maxLength: number): string {
  let result = text.replace(CONTROL_CHARS, " ");
  // Removing one marker can join the pieces around it into a new one ("<!<!---->--"), so repeat.
  for (let previous = ""; previous !== result; ) {
    previous = result;
    result = result.replaceAll("<!--", "").replaceAll("-->", "");
  }
  result = result.replace(/\s+/g, " ").trim();
  return Array.from(result).slice(0, Math.max(0, maxLength)).join("").trim();
}

/** Checks one text value of an answered item: right length, no control characters, no comment markers. */
function textProblem(value: string, maxLength: number): string | undefined {
  if (value === "") return "must not be empty";
  if (Array.from(value).length > maxLength) return `must be at most ${maxLength} characters`;
  if (HAS_CONTROL_CHAR.test(value)) return "must not contain control characters or line breaks";
  if (value.includes("<!--") || value.includes("-->")) return "must not contain comment markers";
  return undefined;
}

/** The problem with an answered value for this item, or undefined when it is fine. */
function valueProblem(item: ChecklistItem, value: string): string | undefined {
  if (item.kind === "choice" && item.choices !== undefined && item.allowOther !== true) {
    return item.choices.includes(value) ? undefined : `must be one of: ${item.choices.join(", ")}`;
  }
  return textProblem(value, item.maxLength);
}

const answerSchemaFor = (item: ChecklistItem) =>
  z
    .object({ value: z.string().max(1_000), source: z.enum(ANSWER_SOURCES) })
    .superRefine((answer, ctx) => {
      const problem = answer.source === "undecided" ? (answer.value === "" ? undefined : "must be empty when undecided") : valueProblem(item, answer.value);
      if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem, path: ["value"] });
    });

/**
 * zod schema for `InitAnswers`, built from CHECKLIST. Every id is optional. An answered item must pass the
 * item's rules; an undecided one must have an empty value. `renderInitFiles` relies on this check.
 */
export const InitAnswersSchema = z.object(
  Object.fromEntries(CHECKLIST.map((item) => [item.id, answerSchemaFor(item).optional()])) as Record<
    ChecklistId,
    z.ZodOptional<ReturnType<typeof answerSchemaFor>>
  >,
);
