// Checks on what an AI model returned: pull out the JSON, validate it, and keep only questions and
// grades that are true to the structure map. Pure functions: no network, env or clock, and none of them throws.
import { AI_LIMITS, AiEnvelopeSchema, AiGradeSchema, AiQuestionSchema, DECISION_CONCEPT } from "./ai-schemas.js";
import type { AiQuestion, QuizItem } from "./ai-schemas.js";
import { DECISIONS_PATH, decisionPromptText } from "./decision-log.js";
import type { DecisionEntry } from "./decision-log.js";
import type { Rubric } from "./scoring.js";
import { dropRepeatedSubjects, subjectKey } from "./quiz-subjects.js";
import { fnv1a32 } from "./structural-questions.js";
import type { StructuralQuestion } from "./structural-questions.js";
import type { StructureMap } from "./structure-map.js";

export type CheckFailure = "not-json" | "invalid" | "semantic";
export type Checked<T> = { ok: true; value: T } | { ok: false; reason: CheckFailure };

// ---------------------------------------------------------------------------
// Getting the JSON out of the content (req 3.1)
// ---------------------------------------------------------------------------

// Some models wrap the JSON in ```json ... ``` even in JSON mode. Plain string operations only: a regular
// expression for this was quadratic and froze for 3.3 s on a 64 KB reply (changed after review).
const FENCE = "```";

/** True for the label after the opening fence (`json`, `ts`, or nothing). Long first lines are never a label. */
function isFenceLabel(line: string): boolean {
  const label = line.trim();
  if (label.length > 32) return false;
  for (const ch of label) {
    const isWordChar = (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_" || ch === "-";
    if (!isWordChar) return false;
  }
  return true;
}

/** Removes one fence that surrounds the whole (already trimmed) text. Text without such a fence is returned as it is. */
function stripFence(text: string): string {
  if (text.length < 2 * FENCE.length || !text.startsWith(FENCE) || !text.endsWith(FENCE)) return text;
  const inner = text.slice(FENCE.length, text.length - FENCE.length);
  const lineBreak = inner.indexOf("\n");
  // A first line that is only a label (```json) is dropped. Without a line break there is no label to drop.
  if (lineBreak !== -1 && isFenceLabel(inner.slice(0, lineBreak))) return inner.slice(lineBreak + 1).trim();
  return inner.trim();
}

/** Trims, removes one surrounding code fence, then parses. A parse failure or a non-object is `not-json`. */
export function extractJson(content: string): Checked<unknown> {
  const text = stripFence(content.trim());
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, reason: "not-json" };
    return { ok: true, value };
  } catch {
    return { ok: false, reason: "not-json" };
  }
}

// ---------------------------------------------------------------------------
// Names a question may talk about (req glossary "Map names")
// ---------------------------------------------------------------------------

/** Paths, function, class and method names, export names and imported names of the parsed files. Never `default` or `*`. */
export function mapNames(map: StructureMap): Set<string> {
  const names = new Set<string>();
  for (const file of map.files) {
    if (!file.parsed) continue;
    names.add(file.path);
    for (const fn of file.functions) names.add(fn.name);
    for (const cls of file.classes) {
      names.add(cls.name);
      for (const m of cls.methods) {
        names.add(m.name);
        names.add(`${cls.name}.${m.name}`);
      }
    }
    for (const e of file.exports) names.add(e.name);
    for (const imp of file.imports) {
      for (const n of imp.names) names.add(n);
      if (imp.defaultName !== undefined) names.add(imp.defaultName);
      if (imp.namespace !== undefined) names.add(imp.namespace);
    }
  }
  names.delete("default");
  names.delete("*");
  return names;
}

// ---------------------------------------------------------------------------
// Checking AI quiz questions (req 3.2 - 3.6)
// ---------------------------------------------------------------------------

type ChoiceQuestion = Extract<AiQuestion, { kind: "mcq" | "what-if" }>;
type ExplainQuestion = Extract<AiQuestion, { kind: "explain" }>;

/** How many valid questions of each kind we keep (req 3.5). */
const KEEP_LIMITS = { mcq: 3, "what-if": 1, explain: 1 } as const;

const MAX_QUIZ_SIZE = 5;

/** True when every choice differs from the others after trimming and ignoring case. */
function choicesAreUnique(choices: string[]): boolean {
  const seen = new Set(choices.map((c) => c.trim().toLowerCase()));
  return seen.size === choices.length;
}

// ---- Grounding: does the question only talk about things in the map? (req 3.3, changed after review) ----

/** Words a question may put in backticks without them being names from the map. */
const LANGUAGE_WORDS = ["null", "undefined", "true", "false", "this", "async", "await", "Promise", "string", "number", "boolean", "void", "Error", "TypeError", "console"];

interface Grounding {
  names: Set<string>; // mapNames: what `refs` may hold
  paths: Set<string>; // paths of parsed files: what `source.path` may hold
  allowed: Set<string>; // what a backticked name may be: names, import sources (`./logger`) and language words
  choiceNames: Set<string>; // what a choice of a name question may be: names, paths and import sources, no language words
}

function groundingOf(map: StructureMap): Grounding {
  const names = mapNames(map);
  const paths = new Set<string>();
  const allowed = new Set<string>([...names, ...LANGUAGE_WORDS]);
  const choiceNames = new Set<string>(names);
  for (const file of map.files) {
    if (!file.parsed) continue;
    paths.add(file.path);
    for (const imp of file.imports) {
      allowed.add(imp.source);
      choiceNames.add(imp.source);
    }
  }
  return { names, paths, allowed, choiceNames };
}

// Letters (any script), digits, `_` and `$`, so `éadd` does not count as containing `add`.
const IDENTIFIER_CHAR = /^[\p{L}\p{N}_$]$/u;

function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENTIFIER_CHAR.test(ch);
}

/** Does `text` contain `name` as a whole identifier? `add` is in "calls `add`" but not in "address". */
function containsName(text: string, name: string): boolean {
  if (name === "") return false;
  for (let from = 0; ; ) {
    const at = text.indexOf(name, from);
    if (at === -1) return false;
    if (!isIdentifierChar(text[at - 1]) && !isIdentifierChar(text[at + name.length])) return true;
    from = at + 1;
  }
}

/** The text between pairs of backticks, in order. Linear: only `indexOf`. */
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

// Looks like a name or a path (`add`, `UserService.findUser`, `src/math.ts`, `./logger`), not like a code snippet.
// Runs on one span of a prompt or choice (at most 400 characters), with no nested repeats.
const NAME_LIKE = /^[A-Za-z_$.@][\w$.@/-]*$/;

/** A backticked span is fine when it is not name-like (a snippet), or when it, or every dotted part of it, is allowed. */
// Any character outside printable ASCII (zero-width spaces, look-alike Cyrillic letters) could hide an invented name.
const NOT_PRINTABLE_ASCII = /[^\x20-\x7E]/;

function spanIsGrounded(span: string, allowed: Set<string>): boolean {
  if (NOT_PRINTABLE_ASCII.test(span)) return false; // `deleteUser\u200b` or `deleteUsеr` must not pass as a snippet
  let name = span.trim();
  const paren = name.indexOf("(");
  if (paren > 0 && name.endsWith(")")) name = name.slice(0, paren).trim(); // `findUser(id)` is the name `findUser`
  if (!NAME_LIKE.test(name)) return true;
  if (allowed.has(name)) return true;
  const parts = name.split(".");
  return parts.length > 1 && parts.every((part) => allowed.has(part));
}

/** True when every backticked name in `text` is a real name of the map. Names without backticks are not checked. */
function backticksAreGrounded(text: string, allowed: Set<string>): boolean {
  return backtickedSpans(text).every((span) => spanIsGrounded(span, allowed));
}

// Concepts whose multiple-choice answers are names or paths from the map (changed Dec 2 after manual test: a choice
// `Number.isInteger` is a JavaScript built-in, not a name of this project).
const NAME_CHOICE_CONCEPTS = new Set<string>(["call-graph", "classes", "exports", "imports", "async-functions"]);

/** A choice as a name: trimmed, without surrounding backticks and without a trailing `()`. */
function choiceAsName(choice: string): string {
  let name = choice.trim();
  if (name.length >= 2 && name.startsWith("`") && name.endsWith("`")) name = name.slice(1, -1).trim();
  return name.endsWith("()") ? name.slice(0, -2) : name;
}

// A yes/no question ("Is `gamma` async?") has no names to invent, so its two answer words are allowed.
// So are "none" and a plain count ("How many functions call `add`?"): neither can be an invented name (changed Dec 2 after review).
const ANSWER_WORDS = new Set(["yes", "no", "true", "false", "none"]);
const PLAIN_INTEGER = /^\d+$/;

function isAnswerWord(choice: string): boolean {
  const text = choice.trim();
  return PLAIN_INTEGER.test(text) || ANSWER_WORDS.has(text.toLowerCase());
}

/** True unless this is a name question (`mcq` or `what-if`) with a choice that is not a name, path, import source, count or answer word. */
function choicesAreMapNames(q: AiQuestion, g: Grounding): boolean {
  if (q.kind === "explain" || !NAME_CHOICE_CONCEPTS.has(q.concept)) return true;
  return q.choices.every((choice) => g.choiceNames.has(choiceAsName(choice)) || isAnswerWord(choice));
}

function refsAreGrounded(q: AiQuestion, g: Grounding): boolean {
  if (!g.paths.has(q.source.path)) return false; // a path of a parsed file, not any name
  if (!q.refs.every((ref) => g.names.has(ref))) return false;
  if (!q.refs.some((ref) => containsName(q.prompt, ref))) return false;
  const texts = q.kind === "explain" ? [q.prompt] : [q.prompt, ...q.choices];
  return texts.every((text) => backticksAreGrounded(text, g.allowed));
}

/** The 3.3 checks that zod cannot do. Returns true when the question may be kept. */
function isMeaningful(q: AiQuestion, g: Grounding): boolean {
  if (!refsAreGrounded(q, g)) return false;
  if (!choicesAreMapNames(q, g)) return false;
  if (q.kind === "explain") {
    // A key point without key terms can never be covered (open question 15), so such a question is not asked.
    return q.rubric !== undefined && q.rubric.keyPoints.every((point) => keyTerms(point).size > 0);
  }
  const answer = q.answer.trim();
  const matches = q.choices.filter((c) => c.trim() === answer).length;
  return choicesAreUnique(q.choices) && matches === 1;
}

// ---- The decision question: grounded in the DECISIONS.md entry instead of the map (Task 13, req 3.8) ----

/** Lower-cased key terms of the entry's Chose and Why text: what a supported choice must be made of. */
function decisionBasis(decision: DecisionEntry): Set<string> {
  return keyTerms(`${decision.fields.chose ?? ""} ${decision.fields.why ?? ""}`);
}
/** A choice is supported when it has key terms and at least half of them are key terms of Chose and Why. */
function isSupported(choice: string, basis: Set<string>): boolean {
  const terms = keyTerms(choice);
  return terms.size >= 1 && 2 * sharedCount(terms, basis) >= terms.size;
}
/** Backticked spans of a decision question: a map name, or text that appears in the entry. */
function decisionBackticksAreGrounded(text: string, g: Grounding, entryText: string): boolean {
  return backtickedSpans(text).every((span) => spanIsGrounded(span, g.allowed) || (span.trim() !== "" && entryText.includes(span)));
}
/** The 3.8 rules for a question with concept `decision`. The 3.3 path and ref rules do not apply to it. */
function isGroundedDecision(q: AiQuestion, decision: DecisionEntry, g: Grounding): boolean {
  if (q.kind !== "mcq" || q.source.path !== DECISIONS_PATH) return false;
  const entryText = decisionPromptText(decision);
  const lowerEntry = entryText.toLowerCase();
  if (!q.refs.every((ref) => containsName(lowerEntry, ref.toLowerCase()))) return false;
  if (!q.refs.some((ref) => containsName(q.prompt.toLowerCase(), ref.toLowerCase()))) return false;
  if (![q.prompt, ...q.choices].every((text) => decisionBackticksAreGrounded(text, g, entryText))) return false;
  const answer = q.answer.trim();
  if (!choicesAreUnique(q.choices) || q.choices.filter((c) => c.trim() === answer).length !== 1) return false;
  const basis = decisionBasis(decision);
  return q.choices.every((choice) => isSupported(choice, basis) === (choice.trim() === answer));
}
/** Keeps the line number only when the path is a file of the map and the line is inside it. */
function checkedSource(q: AiQuestion, map: StructureMap): { path: string; line?: number } {
  const file = map.files.find((f) => f.path === q.source.path);
  const line = q.source.line;
  if (file && line !== undefined && line >= 1 && line <= file.lines) return { path: q.source.path, line };
  return { path: q.source.path };
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Orders the choices by hash of seed, attempt, id and text, so the right answer is not always first (req 3.4). */
function shuffleChoices(choices: string[], id: string, seed: number, attempt: number): string[] {
  const keyed = choices.map((text) => ({ text, value: fnv1a32(`${seed}|${attempt}|${id}#${text}`) }));
  keyed.sort((a, b) => a.value - b.value || compareText(a.text, b.text));
  return keyed.map((k) => k.text);
}

function toChoiceItem(q: ChoiceQuestion, id: string, source: { path: string; line?: number }, seed: number, attempt: number): QuizItem {
  const answer = q.answer.trim();
  const choices = shuffleChoices(
    q.choices.map((c) => c.trim()),
    id,
    seed,
    attempt,
  );
  return {
    id,
    concept: q.concept,
    kind: q.kind,
    choices,
    answerIndex: choices.indexOf(answer),
    prompt: q.prompt.trim(),
    source,
    origin: "ai",
  };
}

function toExplainItem(q: ExplainQuestion, id: string, map: StructureMap): QuizItem {
  // isMeaningful already dropped explain questions without a rubric.
  const rubric = q.rubric as Rubric;
  const modelAnswer = rubric.modelAnswer?.trim().slice(0, AI_LIMITS.maxModelAnswerChars);
  const cleaned: Rubric = { keyPoints: rubric.keyPoints.map((k) => k.trim()) };
  if (modelAnswer) cleaned.modelAnswer = modelAnswer; // an empty model answer is left out
  return {
    id,
    concept: q.concept,
    kind: "explain",
    prompt: q.prompt.trim(),
    source: checkedSource(q, map),
    rubric: cleaned,
    origin: "ai",
  };
}

/** True when the reply holds at least one decision question that passes the 3.8 checks (so its slot is reserved). */
function hasValidDecision(questions: unknown[], decision: DecisionEntry | undefined, g: Grounding): boolean {
  if (decision === undefined) return false;
  return questions.some((raw) => {
    const parsed = AiQuestionSchema.safeParse(raw);
    return parsed.success && parsed.data.concept === DECISION_CONCEPT && isGroundedDecision(parsed.data, decision, g);
  });
}

/**
 * Turns the model's JSON into quiz items. Bad questions are dropped one by one; if fewer than 3 are left
 * the whole reply is `semantic` (product decision 1). The model gives answer text, we compute the index.
 */
export function checkAiQuiz(
  json: unknown,
  map: StructureMap,
  opts: { seed: number; attempt: number; decision?: DecisionEntry },
): Checked<QuizItem[]> {
  const envelope = AiEnvelopeSchema.safeParse(json);
  if (!envelope.success) return { ok: false, reason: "invalid" };

  const grounding = groundingOf(map);
  const counts = { mcq: 0, "what-if": 0, explain: 0 };
  const items: QuizItem[] = [];
  let decisionKept = false; // at most one decision question (req 3.8)
  // The decision question has a reserved slot of the 3 mcq, wherever it is listed (req 3.8, changed after review).
  const reserved = hasValidDecision(envelope.data.questions, opts.decision, grounding);
  const codeMcqLimit = KEEP_LIMITS.mcq - (reserved ? 1 : 0);
  let codeMcq = 0;
  for (const raw of envelope.data.questions) {
    const parsed = AiQuestionSchema.safeParse(raw);
    if (!parsed.success) continue;
    const q = parsed.data;
    const isDecision = q.concept === DECISION_CONCEPT;
    // Without a decision every `decision` question is dropped (req 3.9).
    if (isDecision) {
      if (opts.decision === undefined || decisionKept || !isGroundedDecision(q, opts.decision, grounding)) continue;
    } else if (!isMeaningful(q, grounding)) {
      continue;
    }
    // The decision question uses its reserved slot; code mcq stop one earlier when it exists.
    if (!isDecision) {
      if (q.kind === "mcq" ? codeMcq >= codeMcqLimit : counts[q.kind] >= KEEP_LIMITS[q.kind]) continue;
      if (q.kind === "mcq") codeMcq += 1;
    }
    const id = `ai:${q.kind}:${counts[q.kind]}`;
    counts[q.kind] += 1;
    if (q.kind === "explain") {
      items.push(toExplainItem(q, id, map));
    } else if (isDecision && opts.decision !== undefined) {
      decisionKept = true;
      items.push(toChoiceItem(q, id, { path: DECISIONS_PATH, line: opts.decision.line }, opts.seed, opts.attempt));
    } else {
      items.push(toChoiceItem(q, id, checkedSource(q, map), opts.seed, opts.attempt));
    }
  }
  // One subject once per quiz: a second question about the same (concept, name) is dropped (changed Dec 2 after manual test).
  const distinct = dropRepeatedSubjects(items);
  if (distinct.length < AI_LIMITS.minAiQuestions) return { ok: false, reason: "semantic" };
  return { ok: true, value: distinct };
}

/**
 * Fills a 3-4 question AI quiz up to 5 with structural questions (req 3.7).
 * Order: AI choice questions, then structural ones, then the AI explain question last.
 * A structural question about a (concept, subject) that the quiz already has is skipped (changed Dec 2 after manual test),
 * so pass more structural questions than there is room for.
 */
export function fillQuiz(ai: QuizItem[], structural: StructuralQuestion[]): QuizItem[] {
  const usedIds = new Set(ai.map((q) => q.id));
  const usedSubjects = new Set(ai.map((q) => subjectKey(q)).filter((key): key is string => key !== undefined));
  const room = Math.max(0, MAX_QUIZ_SIZE - ai.length);
  const extra: QuizItem[] = [];
  for (const q of structural) {
    if (extra.length >= room) break;
    if (usedIds.has(q.id)) continue;
    const key = subjectKey(q);
    if (key !== undefined && usedSubjects.has(key)) continue;
    usedIds.add(q.id);
    if (key !== undefined) usedSubjects.add(key);
    extra.push({ ...q, origin: "structural" });
  }
  const explain = ai.filter((q) => q.kind === "explain");
  const choice = ai.filter((q) => q.kind !== "explain");
  return [...choice, ...extra, ...explain];
}

// ---------------------------------------------------------------------------
// Grading an explanation (req 5.5 - 5.7)
// ---------------------------------------------------------------------------

// Words that say nothing about the code. Matching on them would let any long answer pass.
const STOP_WORDS = new Set(["this", "that", "with", "from", "when", "then", "into", "which", "what", "there", "their", "about", "function", "return", "returns", "value", "code"]);

/** Lower-cased words of 4+ characters without stop words; one trailing `s` is dropped from words of 5+ characters. */
export function keyTerms(text: string): Set<string> {
  const terms = new Set<string>();
  for (const token of text.toLowerCase().split(/[^a-z0-9_$]+/)) {
    if (token.length < 4 || STOP_WORDS.has(token)) continue;
    terms.add(token.length >= 5 && token.endsWith("s") ? token.slice(0, -1) : token);
  }
  return terms;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function sharedCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const term of a) if (b.has(term)) count += 1;
  return count;
}

/** The evidence test: the answer has at least half of the key point's key terms (at least 1). No key terms: never covered. */
function hasEvidence(point: string, answerTerms: Set<string>): boolean {
  const terms = keyTerms(point);
  if (terms.size === 0) return false;
  return sharedCount(terms, answerTerms) >= Math.max(1, Math.ceil(terms.size / 2));
}

/** The feedback for a blank explain answer (changed Dec 2 after manual test). */
export const BLANK_ANSWER_FEEDBACK = "No answer was given.";
// Characters that show nothing: whitespace (including no-break space), every Unicode format and control character
// (zero-width, soft hyphen, invisible math operators, bidi marks), the combining grapheme joiner, the Hangul fillers
// and the variation selectors (changed Dec 2 after review).
const INVISIBLE = /[\s\p{Cf}\p{Cc}\u034f\u115f\u1160\u3164\ufe00-\ufe0f]/gu;
/** True for an answer with nothing visible in it: empty, whitespace or only invisible characters. */
export function isBlankAnswer(answer: string): boolean {
  return answer.replace(INVISIBLE, "") === "";
}
/**
 * Grades without AI: a key point is covered when the answer passes the evidence test for it.
 * Rough, and a pasted list of names can game it (product decision 2).
 */
export function keywordGrade(rubric: Rubric, answer: string): { score: number; covered: number[] } {
  const answerTerms = keyTerms(answer);
  const covered: number[] = [];
  rubric.keyPoints.forEach((point, index) => {
    if (hasEvidence(point, answerTerms)) covered.push(index);
  });
  return { score: round2(covered.length / Math.max(1, rubric.keyPoints.length)), covered };
}

/**
 * Turns the model's `{ covered, feedback }` into a score. The model only names key points; we count them.
 * A key point counts only if the model lists it AND the answer passes the same evidence test as `keywordGrade`
 * (product decision 3). So the AI score is never above the keyword score: the model cannot give credit for a
 * key point the answer has no evidence for. The AI can only confirm or lower the keyword result.
 * The feedback is untrusted text from the model; it is only trimmed and cut here, and a UI must show it as plain text.
 */
export function checkGrade(json: unknown, rubric: Rubric, answer: string): Checked<{ score: number; feedback: string }> {
  const parsed = AiGradeSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const evidenced = new Set(keywordGrade(rubric, answer).covered);
  const counted = new Set(parsed.data.covered.filter((index) => evidenced.has(index))); // out-of-range indexes are never evidenced
  const score = round2(Math.min(1, Math.max(0, counted.size / Math.max(1, rubric.keyPoints.length))));
  return { ok: true, value: { score, feedback: parsed.data.feedback.trim().slice(0, AI_LIMITS.maxFeedbackChars) } };
}
