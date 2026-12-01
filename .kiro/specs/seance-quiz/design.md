# Design: `seance quiz` and `seance review` (Task 7)

Core stays pure (no fs, git, env, clock, network). The CLI passes in the state, file contents, `today` and answers. Defaults D1-D3 of `requirements.md` are written in; a changed decision touches only the places marked with its id. No new npm dependency. Reused as they are: `scoreQuiz`, `EXPLAIN_MISS_BELOW` (`scoring.ts`), `gateDecision`, `DEFAULT_PASS_MARK` (`gate.ts`), `nextReview`, `newCard`, `Card`, `Quality` (`sm2.ts`), `generateStructuralQuestions`, `fnv1a32` (`structural-questions.ts`), `buildStructureMap` (`structure-map.ts`), `QuizItemSchema`, `QuizItem`, `QUIZ_CONCEPTS`, `AI_LIMITS` (`ai-schemas.ts`), `keywordGrade` (`ai-check.ts`), `SeanceStateSchema`, `STATE_PATH`, `STATE_LIMITS`, `serializeState`, `emptyState` (`seance-state.ts`), `SeanceConfigSchema`, `firstIssuePath` (`seance-config.ts`), `isExcludedPath`, `pickMapFiles` extension list (`sync-changes.ts`), `parseNulPaths` (`git-parse.ts`); `readExisting`, `resolveRoot`, `writeAtomic`, `errorCode`, `REAL_WRITE_OPS`, `WriteOps` (`init-fs.ts`), `createGitRunner`, `GitRunner` (`git.ts`), `Prompter`, `PromptCancelled` (`prompter.ts`); `generateQuiz`, `gradeExplanation`, `readChainConfig`, `ClientFactory`, `ChainConfig` (`@seance/ai`). `seance-state.ts` is not changed: every new field is an unknown key there and is checked by the new schemas.

## Data flow
```mermaid
flowchart LR
  S[read state + config<br/>zod, caps] --> F[files: pendingQuiz.files<br/>or git ls-files -> pickQuizFiles]
  F --> M[readExisting -> buildStructureMap<br/>formatMapSummary printed]
  M --> P{pickQuizSource}
  P -->|offline / structural| Q1[generateStructuralQuestions]
  P -->|local-ai| N[notice line] --> Q2[backend.makeQuiz = generateQuiz]
  Q1 --> A[QuizSession: ask, check, grade]
  Q2 --> A
  A -->|Ctrl+C| X[exit 130, nothing written]
  A --> R[finishSession: scoreQuiz + gateDecision]
  R --> U[applyQuizResult -> writeAtomic<br/>merge once on changed]
```
`seance review`: read state -> `dueCards` -> ask each (`reorderChoices`, grade explain via backend) -> `applyReviewResult` -> write.

## Types
```ts
// core/terminal-text.ts
export function toPlainText(text: string, options?: { keepNewlines?: boolean; maxChars?: number }): string;

// core/map-summary.ts
export const MAX_SUMMARY_FILES = 10;
export function formatMapSummary(map: StructureMap): string[];   // header + at most 10 file lines + "and N more" line

// core/quiz-session.ts
export type QuizSource = "offline" | "local-ai" | "structural";  // Task 8 adds "hosted"
export function pickQuizSource(input: { offline: boolean; providerCount: number }): QuizSource;
export type AnswerOutcome =
  | { questionId: string; kind: "choice"; choiceIndex: number; correct: boolean }
  | { questionId: string; kind: "graded"; score: number; rough: boolean };
export interface QuizSession { readonly questions: readonly QuizItem[]; readonly outcomes: readonly AnswerOutcome[] }
export function startSession(questions: readonly QuizItem[]): QuizSession;   // RangeError: 0 or > 10 questions, duplicate id, item failing QuizItemSchema
export function currentQuestion(session: QuizSession): QuizItem | undefined; // questions[outcomes.length]
export function answerChoice(session: QuizSession, choiceIndex: number): { session: QuizSession; correct: boolean; correctIndex: number };
export function answerGraded(session: QuizSession, score: number, rough: boolean): QuizSession;
// both: RangeError when complete, wrong kind for the current question, index outside choices, score not finite in [0,1]
export function isComplete(session: QuizSession): boolean;
export interface QuizSummary { result: QuizResult; gate: GateResult; passMark: number; mode: GateMode;
  missed: QuizItem[] }                                     // missed questions in question order (qualityFor < 3)
export function finishSession(session: QuizSession, gate: { mode: GateMode; passMark: number }): QuizSummary;  // RangeError when not complete
export function qualityFor(outcome: AnswerOutcome): Quality;                  // req 6.3
export function reorderChoices(item: QuizItem, attempt: number): QuizItem;    // RangeError: attempt not a safe integer >= 0
export function formatQuizResult(summary: QuizSummary, cards: { added: number; notAdded: number; firstReview?: string }): string[];

// core/quiz-cards.ts
export const MAX_REVIEW_PER_SESSION = 20;
export const MAX_QUIZ_FILES = 50;
export interface ReviewCard extends Card { concept: QuizConcept; question: QuizItem; addedAt: string; reviews: number; [key: string]: unknown }
export const ReviewCardSchema;          // z.looseObject: Card fields as in seance-state + concept enum, question QuizItemSchema, addedAt YYYY-MM-DD, reviews int 0..100 000
export interface QuizProgress { attempts: number; lastResult?: { at: string; score: number; understood: boolean; source: QuizSource } }
export const QuizProgressSchema;        // attempts int 0..100 000 (default 0), lastResult optional
export function readProgress(pending: PendingQuiz | undefined): QuizProgress;   // invalid -> { attempts: 0 }
export function cardKey(item: QuizItem): string;                                // req 6.4
export function quizSeed(pending: PendingQuiz | undefined, paths: readonly string[]): number;
export function pickQuizFiles(paths: readonly string[]): string[];
export interface QuizRecord { quizId: string | null; summary: QuizSummary; session: QuizSession;
  today: string; at: string; source: QuizSource }   // today YYYY-MM-DD local, at ISO UTC
export interface QuizApply { state: SeanceState; added: string[]; updated: string[]; notAdded: number }
export function applyQuizResult(state: SeanceState, record: QuizRecord): QuizApply;
export interface DueCard { key: string; card: ReviewCard }
export function dueCards(cards: Readonly<Record<string, Card>>, today: string, limit?: number): { due: DueCard[]; invalid: number };
export function nextDueDate(cards: Readonly<Record<string, Card>>): string | undefined;  // earliest dueAt of a valid card
export interface ReviewOutcome { key: string; outcome: AnswerOutcome }
export function applyReviewResult(state: SeanceState, reviews: readonly ReviewOutcome[], today: string): SeanceState;

// cli/quiz-backend.ts (I/O; the Task 8 seam)
export interface QuizBackend {
  source: QuizSource;
  sendsCode: boolean;
  label: string;                         // "gemini, nvidia" (configured provider names, de-duplicated) or "none"
  makeQuiz(input: QuizInput): Promise<{ questions: QuizItem[]; servedBy: string; model?: string }>;
  grade(item: QuizItem, answer: string): Promise<{ score: number; feedback: string; rough: boolean }>;
}
export function createBackend(source: QuizSource, deps: { config: ChainConfig; clientFactory?: ClientFactory }): QuizBackend;
// offline / structural: makeQuiz = structural questions (no network), grade = keywordGrade + the keyword feedback text
// local-ai: makeQuiz = generateQuiz(input, chainDeps), grade = gradeExplanation(item, answer, chainDeps)

// cli/quiz-io.ts
export type StateRead = { ok: true; state: SeanceState; text: string | undefined } | { ok: false };
export function readState(root: string): Promise<StateRead>;
export function readGate(root: string): Promise<{ mode: GateMode; passMark: number; warning?: string }>;
export function saveWithRetry(root: string, read: StateRead & { ok: true }, apply: (s: SeanceState) => SeanceState,
  ops?: Partial<WriteOps>): Promise<"written" | "conflict">;   // throws on a write error (caller prints 8.5)

// cli/commands/quiz.ts, review.ts
export interface QuizOptions { dir?: string; offline?: boolean }
export interface QuizDeps { cwd: string; out: (line: string) => void; prompter: Prompter; isTTY: boolean; now: () => Date;
  env: Readonly<Record<string, string | undefined>>;
  clientFactory?: ClientFactory;   // tests: fake provider replies (as in packages/ai test-support)
  git?: GitRunner; fs?: Partial<WriteOps> }
export function runQuiz(options: QuizOptions, deps: QuizDeps): Promise<number>;
export type ReviewOptions = QuizOptions;
export function runReview(options: ReviewOptions, deps: QuizDeps): Promise<number>;
```

## Plain text (req 4.2)
`toPlainText(text, { keepNewlines = false, maxChars })`, in this order:
1. Remove OSC/DCS/SOS/PM/APC strings: `/\x1b[\]PX^_][\s\S]*?(\x07|\x1b\\|$)/g` (an unterminated one runs to the end of the text).
2. Remove CSI: `/(\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g`.
3. Remove other ESC sequences: `/\x1b[\x20-\x2f]*[\x30-\x7e]/g`.
4. `\r\n` and lone `\r` -> `\n`; then `\n` -> `\n` when `keepNewlines`, else a space; `\t` -> a space.
5. Remove every remaining char in `[\x00-\x09\x0b-\x1f\x7f-\x9f]` (`\n` only stays with `keepNewlines`), `[\u202a-\u202e\u2066-\u2069]`, `[\u2028\u2029]` and (changed after review) `[\u200e\u200f\u061c]`.
6. When `maxChars` is given, cut to that many code points (`...` added in place of the last 3).
Never throws. Only `formatMapSummary` lines and printed choices / prompts / feedback go through it; answers typed by the user are not changed.

## Map summary (req 2.4)
```
Structure map: {n} {file|files} ({p} parsed), {e} exports, {f} functions, {c} classes
  {path}: exports {names}; imports {sources}
  {path}: not parsed ({language})
  and {r} more files
```
Files in map order (sorted by path). `names` = `exports[].name` except `*`, then `commonjsExports`, duplicates removed, first 6 joined by `, `, then ` +{k} more`; `no exports` when empty. `; imports {sources}` (first 4 `imports[].source`, deduplicated, ` +{k} more`) only when there is one. `e` = count of those names over all files; `f` = `functions.length` + methods; `c` = `classes.length`. At most 10 file lines; `and {r} more files` when more. Every line goes through `toPlainText(line, { maxChars: 300 })`.

## Session and checks (req 5.x, 6.3)
`startSession` validates each item with `QuizItemSchema`. `answerChoice` compares `choiceIndex` with `answerIndex`. `finishSession` maps outcomes to `QuizAnswer`s (`choice` / `graded`), calls `scoreQuiz(questions, answers)` and `gateDecision(result.score, passMark, mode)`; `missed` = questions whose `qualityFor` is below 3 (same set as `result.missedConcepts` by concept).

`qualityFor`: see req 6.3. Thresholds compare the raw score (already 2 decimals from the grader).

`reorderChoices(item, attempt)`: explain items and `attempt === 0` return the item unchanged. Else the index list `0..n-1` is sorted by `fnv1a32(`${attempt}|${item.id}|${i}#${choices[i]}`)` then by index; `choices` follow that order and `answerIndex` is the new position of the old index. Indexes, not texts, are tracked, so duplicate choice texts are safe.

`pickQuizSource`: `offline` -> `"offline"`; else `providerCount > 0` -> `"local-ai"`; else `"structural"`.

## Cards (req 6.x, 7.x)
**Card key**: `${item.concept}:${fnv1a32(`${item.source.path}\n${item.kind}\n${item.prompt}`).toString(16).padStart(8, "0")}` (at most 15 + 1 + 8 = 24 chars, under `STATE_LIMITS.maxCardKeyChars`).

**`applyQuizResult(state, record)`** (D1 default): work on a copy of the state; `lastSync` and every top-level unknown key are copied unchanged. For each question in order, skipping a key already handled in this record:
- key exists in `cards` and passes `ReviewCardSchema`: `{ ...card, ...nextReview(card, q, today), reviews: card.reviews + 1 }` -> `updated`. A key that exists but fails the schema is left alone (not updated, not replaced).
- key absent and `q < 3`: candidate `{ ...nextReview(newCard(today), q, today), concept, question: item, addedAt: today, reviews: 0 }`; added only when the card count stays <= 200 and `utf8Bytes(serializeState(next)) <= STATE_LIMITS.maxBytes`, else `notAdded += 1`.
Then, when `state.pendingQuiz?.id === record.quizId`: `pendingQuiz = { ...pendingQuiz, attempts: readProgress(p).attempts + 1, lastResult: { at, score, understood, source } }`. The size check runs on the state with the progress fields already set.

**`dueCards(cards, today, limit = 20)`**: entries whose card passes `ReviewCardSchema` and `dueAt <= today` (string compare of `YYYY-MM-DD`), sorted by `dueAt` then key (UTF-16), first `limit`; `invalid` = entries failing the schema (due or not).

**`applyReviewResult(state, reviews, today)`**: for each `{ key, outcome }`, `cards[key] = { ...card, ...nextReview(card, qualityFor(outcome), today), reviews: card.reviews + 1 }`; a key that is missing or invalid is ignored (the merge-on-retry case of req 8.4). Everything else unchanged.

**`quizSeed`**: pending -> `parseInt(pending.id.slice(5), 16)`; else `fnv1a32(paths.join("\n"))`. **`pickQuizFiles`**: paths with a lower-cased extension of `.js .jsx .mjs .cjs .ts .tsx .mts .cts`, not `isExcludedPath` (**changed after review:** that now also covers `.kiro/seance/` and `node_modules/` paths, see seance-sync 3.3), unique, sorted by UTF-16, first 50.

## CLI flow (`runQuiz`)
1. Resolve `--dir`, `stat` (1.2), `resolveRoot`.
2. `readState` (8.1): invalid -> line, exit 1. `readGate` (5.2): print the warning if any.
3. TTY check (1.3).
4. Paths: `pendingQuiz.files`, or `git ls-files` (`deps.git` or `createGitRunner(root)`) -> `parseNulPaths` -> `pickQuizFiles`; git not ok -> 2.2 line, exit 0.
5. Read files (2.3), `buildStructureMap` in try/catch; print `formatMapSummary`.
6. `source = pickQuizSource({ offline, providerCount: config.providers.length })` with `config = readChainConfig(deps.env)`; `backend = createBackend(source, { config, clientFactory })`.
7. `seed`, `attempt` (3.4). `local-ai`: print 3.3 notice, then `backend.makeQuiz`; **(changed after review)** the answer-grading notice (as in `runReview`) is passed to `askQuestion` as `beforeGrade`, printed once before the first network grade, and not at all when the 3.3 notice was printed (so a session on stored questions with an explain question and keys still tells the user); print the `Questions by` line. Others: `backend.makeQuiz` (structural, no network). No valid question -> stored questions with `reorderChoices` (3.5) -> none: 2.5 line, exit 0.
8. `startSession`; for each question: prompt (4.1), check / grade (4.3, 4.4). `PromptCancelled` anywhere -> 9.1.
9. `finishSession`; `applyQuizResult` on the read state; `saveWithRetry` (8.3, 8.4); `conflict` -> 8.4 line, exit 1; throw -> 8.5, exit 1.
10. Print `formatQuizResult`; exit code by gate (5.4).

`runReview`: steps 1-2 (no gate), `dueCards`; none -> 7.2 line, exit 0; then TTY check (with `n` due); backend as in step 6 (no `makeQuiz`); the 7.4 notice before the first `backend.grade` call when `source === "local-ai"`; ask each card; `applyReviewResult`; `saveWithRetry`; print 7.5 lines; exit 0.

`saveWithRetry`: `next = apply(read.state)`; `SeanceStateSchema.parse(next)` (a failure is a programming error, reported as a write error); **(changed after review)** `serializeState(next)` over `STATE_LIMITS.maxBytes` bytes -> throw code `STATE_TOO_LARGE` before any write (same handling as a write error, exit 1; `saveWithRetry` may call `apply` twice, only the last result is written, so the callers keep the last one); `writeAtomic(root, STATE_PATH, serializeState(next), read.text, ops)`; on `changed`, `readState` again; ok -> `apply` and `writeAtomic` once more; invalid or `changed` again -> `"conflict"`.

`src/index.ts` adds `quiz` ("Quiz yourself on the latest change") and `review` ("Review missed concepts that are due"), each with `--dir <path>` and `--offline`, wired with `createInquirerPrompter()`, `isTTY: process.stdin.isTTY === true`, `env: process.env`, `now: () => new Date()`.

## Output
Lines of `formatQuizResult` (percent = `Math.round(x * 100)`):
```
Score: {s}% (pass mark {m}%).
{gate line}
Missed: {concepts joined by ", "}. {a} new review {card|cards}, first review {date}.     (only when missed is not empty)
{k} missed {question|questions} not saved as cards (state file full)                     (only when notAdded > 0)
```
Gate line: `passed` -> `Passed.`; `soft-below` -> `Allowed, but not understood yet. Run seance review when cards are due.`; `strict-below` -> `Not passed. Run seance quiz again to retake it (choices reshuffled).`; `gate-off` -> `Gate is off.`. When missed is not empty but `a` is 0 (all were existing cards): `Missed: {concepts}. Existing review cards updated.`

| Case | Line | Exit |
|---|---|---|
| bad `--dir` | `seance quiz: --dir is not a folder` | 1 |
| invalid state | `seance quiz: .seance/state.json is invalid; fix or delete it` | 1 |
| no TTY | `seance quiz needs a terminal (it asks questions)` | 1 |
| no pending, no git | `seance quiz: no pending quiz; run seance sync after a change` | 0 |
| nothing to ask | `seance quiz: nothing to quiz on (no readable JS or TS files)` | 0 |
| network notice | 3.3 / 7.4 lines | |
| cancelled | `quiz cancelled, nothing saved` | 130 |
| conflict | `seance quiz: .seance/state.json changed during the quiz; results not saved` | 1 |
| write failed | `seance quiz: could not write .seance/state.json: {code}` | 1 |
| strict below | gate line above | 1 (D2) |
`seance review` uses the same lines with `review` in place of `quiz`, plus 7.2 and 7.5.

## Correctness properties (fast-check, `numRuns` 100)
Generators: `arbItem` = valid `QuizItem`s (mcq / what-if with 2-4 choices from a pool that includes duplicates, `\x1b[31m`, `\u202e`, long names; explain with a 1-5 key-point rubric; concept from `QUIZ_CONCEPTS`; path from a small pool); `arbQuiz` = 1-10 `arbItem` with unique ids; `arbOutcomes` = a valid outcome per question; `arbState` = `SeanceStateSchema`-valid state with 0-30 cards (mix of valid `ReviewCard`s, plain `Card`s without extras, random extra keys), optional pending quiz with or without progress fields, random top-level keys; `arbDate` = dates 2026-01-01..2027-12-31.

| # | Property | Req |
|---|---|---|
| P1 | `toPlainText(fc.string() / fc.fullUnicodeString() mixed with escape pieces)`: never throws; result has no char in `[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u2028\u2029\u200e\u200f\u061c]` (with `keepNewlines`, `\n` allowed); idempotent; a string of only `[\x20-\x7e]` without ESC is returned unchanged; with `maxChars`, at most that many code points. | 4.2 |
| P2 | `reorderChoices(item, a)` for `a` 0..1000: same multiset of choices; `choices[answerIndex]` is the original correct text; deterministic; explain items unchanged; result passes `QuizItemSchema`; `cardKey` unchanged. | 3.4, 3.5, 7.3 |
| P3 | `qualityFor`: integer 0..5; for graded scores `s1 <= s2` gives `q1 <= q2`; `q < 3` exactly when `scoreQuiz` counts the question as missed (choice wrong, or score < `EXPLAIN_MISS_BELOW`). | 6.1, 6.3 |
| P4 | Session: answering `arbQuiz` in order with `arbOutcomes` completes after exactly n answers; `finishSession(...).result` deep-equals `scoreQuiz` of the same answers; score in [0, 1]; `strict` never `allowed` below the pass mark; answering a complete session or with the wrong kind throws `RangeError`. | 5.1 |
| P5 | `cardKey`: deterministic; matches `^[a-z-]+:[0-9a-f]{8}$` with the item's concept as prefix; at most 100 chars; independent of `id` and of choice order. | 6.4 |
| P6 | `applyQuizResult(arbState, record)`: result passes `SeanceStateSchema`; serialised size <= 262 144 bytes when the input was; at most 200 cards; `lastSync`, top-level extra keys and every card whose key is not in the quiz are deep-equal to the input; every missed question's key is in `added`, `updated`, or counted in `notAdded` / an invalid existing card; no correctly answered question adds a card; `pendingQuiz.attempts` grows by exactly 1 when the id matches, else the pending quiz is unchanged. (changed after review) Some quiz questions are drawn from the stored `question` of the state's cards (valid and invalid ones), so the "existing card" branches (quality >= 3 keeps the card, quality < 3 updates a valid card, an invalid card is left alone) run inside the property. | 6.1, 6.2, 6.5, 6.6, 8.3 |
| P7 | `dueCards(cards, today, limit)`: every result has `dueAt <= today` and passes `ReviewCardSchema`; sorted by (`dueAt`, key); length = min(limit, number of valid due cards); `invalid` = number of entries failing the schema. | 7.1 |
| P8 | `applyReviewResult`: only reviewed valid keys change; each changed card equals `nextReview(old, qualityFor(o), today)` plus `reviews + 1` with its other fields kept; unknown keys missing from `cards` are ignored; result passes the schema. | 7.3, 8.4 |
| P9 | `formatMapSummary(map)` for maps from `buildStructureMap` on generated small sources: at most 12 lines; deterministic; every line equals `toPlainText(line)`. `pickQuizFiles`: sorted unique subset, allowed extensions only, no excluded path, at most 50. | 2.2, 2.4 |

## Example tests (exact values)
- **E1** `toPlainText("a\x1b[31mred\x1b[0m b")` -> `"ared b"`; `toPlainText("x\x1b]0;title\x07y")` -> `"xy"`; `toPlainText("\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\")` -> `"link"`; `toPlainText("\u202eevil\u2066")` -> `"evil"`; `toPlainText("tab\there")` -> `"tab here"`; `toPlainText("l1\r\nl2\rl3")` -> `"l1 l2 l3"`, with `keepNewlines` -> `"l1\nl2\nl3"`; `toPlainText("\x9b2J!")` -> `"!"`; `toPlainText("a\x1b]0;rest")` -> `"a"`; `toPlainText("bell\x07")` -> `"bell"`; `toPlainText("abcdef", { maxChars: 5 })` -> `"ab..."`.
- **E2** `formatMapSummary` of the map of `src/math.ts` = `export function add(a, b) { return a + b }\nexport function sub(a, b) { return a - b }` and `src/app.ts` = `import { add } from "./math.js";\nexport function main() { return add(1, 2) }` ->
  ```
  Structure map: 2 files (2 parsed), 3 exports, 3 functions, 0 classes
    src/app.ts: exports main; imports ./math.js
    src/math.ts: exports add, sub
  ```
- **E3** `qualityFor` choice correct -> 4, wrong -> 1; graded 1 -> 5, 0.9 -> 5, 0.75 -> 4, 0.7 -> 4, 0.5 -> 3, 0.49 -> 2, 0.25 -> 2, 0.24 -> 1, 0.01 -> 1, 0 -> 0.
- **E4** Session of 4 MCQs and 1 explain; answers: 3 correct, 1 wrong (concept `imports`), explain graded 0.5 -> `result.score` 0.7, `missedConcepts ["imports"]`; `finishSession(s, { mode: "strict", passMark: 0.7 }).gate` -> `{ allowed: true, understood: true, reason: "passed" }`. Same with the explain graded 0.4 -> score 0.68, `strict-below`, `missed` = the wrong MCQ and the explain question.
- **E5** `applyQuizResult(emptyState(), …)` with today `2026-11-30`, at `2026-11-30T10:00:00.000Z`, one wrong MCQ `q1` (concept `exports`) and one correct `q2` -> `added = [cardKey(q1)]`, `updated = []`, `cards[cardKey(q1)]` = `{ ease: 1.96, interval: 1, repetitions: 0, dueAt: "2026-12-01", concept: "exports", question: q1, addedAt: "2026-11-30", reviews: 0 }`; no card for `q2`. An explain graded 0.3 instead -> `{ ease: 2.18, interval: 1, repetitions: 0, dueAt: "2026-12-01", … }`.
- **E6** `applyReviewResult` on that card with a correct answer on `2026-12-01` -> `{ ease: 1.96, interval: 1, repetitions: 1, dueAt: "2026-12-02", reviews: 1, … }`; again correct on `2026-12-02` -> `interval 6, repetitions 2, dueAt "2026-12-08", reviews 2`; then wrong on `2026-12-08` -> `ease 1.42, interval 1, repetitions 0, dueAt "2026-12-09", reviews 3`.
- **E7** `dueCards` with cards due `2026-11-29` (key `b:…`), `2026-11-30` (key `a:…`), `2026-12-01`, and one plain `Card` without `question`, today `2026-11-30` -> `due` keys in order [`2026-11-29` card, `2026-11-30` card], `invalid: 1`. `nextDueDate` of the same -> `"2026-11-29"`.
- **E8** `cardKey` of `{ concept: "imports", source: { path: "src/app.ts" }, kind: "mcq", prompt: "P" }` equals `"imports:" + fnv1a32("src/app.ts\nmcq\nP").toString(16).padStart(8, "0")`, and is the same for ids `ai:mcq:0` and `import-from:x`.
- **E9** `reorderChoices(item, 0)` returns `item`; for `choices ["a", "b", "c", "d"], answerIndex 2` and attempts 1..20 the correct text is always `"c"` at the new `answerIndex`, and at least one attempt gives a different order.
- **E10** `formatQuizResult` for score 0.6, pass mark 0.7, `strict-below`, missed concepts `exports, imports`, added 2, first review `2026-12-01` ->
  ```
  Score: 60% (pass mark 70%).
  Not passed. Run seance quiz again to retake it (choices reshuffled).
  Missed: exports, imports. 2 new review cards, first review 2026-12-01.
  ```
- **E11** `pickQuizFiles(["b.ts", "a.md", "PROJECT.md", ".seance/x.js", "a.TSX", "b.ts"])` -> `["a.TSX", "b.ts"]`. `pickQuizSource({ offline: true, providerCount: 3 })` -> `"offline"`; `{ offline: false, providerCount: 0 }` -> `"structural"`.
- **E12** `QuizProgressSchema` rejects `attempts: -1` and `readProgress` then gives `{ attempts: 0 }`; `ReviewCardSchema` rejects a card whose `question.answerIndex` is outside its choices.

## Integration tests (`commands/quiz.test.ts`, `commands/review.test.ts`)
Temp folders from `fs.mkdtemp`; the state file written by the test; a scripted `Prompter` (answers by question id or index; throws `PromptCancelled` on request); `now` fixed at `2026-11-30T10:00:00` local; `env` holds fake keys only when a test needs AI; `clientFactory` from a fake like `packages/ai/src/test-support/fake-client.ts` that records calls and the order relative to `out` lines. No real network.
- **Q1** Pending quiz on a fixture that gives 5 structural questions (`packages/core/fixtures/project/src/*.ts`, copied), `--offline`, env with keys: the map summary is printed before the first prompt; 5 structural questions; 2 answered wrong (score 0.6); the factory is never called; state has 2 new cards due `2026-12-01` (or fewer when two questions share a key), `pendingQuiz.attempts 1`, `lastSync` byte-identical in JSON; config `strict` 0.7 -> exit 1.
- **Q2** Same without `--offline`, fake provider returns a valid 5-question reply (3 mcq, 1 what-if, 1 explain) and a valid grade: the 3.3 notice is printed before the factory's first call; `Questions by gemini (…)`; explain graded by the fake; exit by gate.
- **Q3** No keys in env: no notice, no factory call, `Questions from the code structure (AI unavailable)`.
- **Q4** `PromptCancelled` at question 3: `quiz cancelled, nothing saved`, exit 130, state bytes unchanged.
- **Q5** `isTTY: false`: exit 1, no prompt, no factory call, state unchanged. Invalid state `{`: exit 1 before any prompt.
- **Q6** A model prompt and choice containing `\x1b[2J` and `\u202e`: no `out` line and no prompter message or choice name contains `\x1b` or `\u202e`.
- **Q7** Retake: run twice with the same scripted indexes; the second run asks with attempt 1 (at least one question's choice order differs) and `attempts` is 2.
- **Q8** `deps.fs.writeFile` edits the state file once before the first rename: the retry merges (cards saved, the edit kept). Editing it on both tries: conflict line, exit 1. `fs.rename` throws `EACCES`: `could not write .seance/state.json: EACCES`, exit 1.
- **Q9** No pending quiz: a fake `GitRunner` returning `src/a.ts\0README.md\0` -> quiz on `src/a.ts`; a runner returning `not-found` -> 2.2 line, exit 0.
- **Q10** Config missing -> gate `soft`, exit 0 below the pass mark; config invalid -> warning line, `soft`.
- **Q11** (changed after review) No parsed file, a stored explain question, keys set, a fake provider: the sending your answers ... notice is printed once before the first grade call; with --offline or no keys it is not.
- **Q12** (changed after review) Project in a sub-folder of the temp dir, a valid secret.ts in the parent, the pending quiz lists ../secret.ts: no provider client is created or called and the output is 
othing to quiz on.
- **Q13** (changed after review) A state whose new serialisation is over 256 KB is not written: could not write .seance/state.json: STATE_TOO_LARGE, exit 1 (unit test of saveWithRetry).
- **R1** Review: 2 due cards and 1 not due; answers correct and wrong -> cards updated as E6, the not-due card unchanged; 7.5 line; exit 0.
- **R2** One card due `2026-12-03`, nothing due today, `isTTY: false` -> `nothing due today; next review 2026-12-03`, exit 0, nothing written. No cards -> `no review cards yet; run seance quiz`.
- **R3** A card without `question` is skipped, counted, and kept byte-identical in JSON.
- **R4** `PromptCancelled` during review -> exit 130, state unchanged.
- **R5** An explain card with `--offline` -> keyword grade, `(rough keyword match)`, no factory call; without `--offline` and with keys -> the 7.4 notice before the first factory call.

## Error handling
Core functions never throw on data read from disk (schemas and `readProgress` decide); they throw `RangeError` only for programming errors (an incomplete session, a bad attempt, an invalid item passed to `startSession`). `runQuiz` / `runReview` return exit codes and never call `process.exit`; `index.ts` already maps an unexpected throw to exit 1. Provider errors never reach the user: `generateQuiz` and `gradeExplanation` fall back on their own.

## Decision question (added Dec 1: decision log; req 11.x)

**Types.** `cli/src/quiz-backend.ts` `QuizInput` gains `decision?: DecisionEntry`. `local-ai` passes it to `generateQuiz`; `hosted` sends `decisionPromptText(decision)` (hosted-api design "Decision field"); `offline` / `structural` ignore it. `cli/src/quiz-io.ts` gains `readDecision(root): Promise<DecisionEntry | undefined>`: `readExisting(root, DECISIONS_PATH, DECISION_LIMITS.maxFileBytes)`; not a `file` -> undefined; else `latestDecision(parseDecisionLog(text))`, kept only when `hasChoice`. Never throws (a read error is undefined).

**CLI flow changes** (`runQuiz` step 7): when `backend.sendsCode` and the map has a parsed file, `decision = await readDecision(root)` first; the hosted consent question and the 3.3 notice add ` and the latest DECISIONS.md entry` after `({kb} KB)` when `decision` is set; `backend.makeQuiz({ map, files, seed, attempt, ...(decision ? { decision } : {}) })`. After a hosted No the structural backend is used and `decision` is dropped. Nothing else in the flow changes: questions, cards and the result lines treat a `decision` item like any `mcq`.

**Web app** (`apps/web`): no change in behaviour; if a `Record<QuizConcept, ...>` label map exists, it gains `decision: "decision"` so `npm run typecheck` passes.

**Integration tests** (`commands/quiz.test.ts`, fake `ClientFactory`):
- **Q14** `local-ai`, `DECISIONS.md` with the template and 2 entries: the notice has ` and the latest DECISIONS.md entry`; the fake's user message holds the second entry's `decisionPromptText` and not the first; the fake returns 2 code MCQs + 1 grounded decision MCQ + what-if + explain; the decision question is asked as `[decision] DECISIONS.md`; answering it wrong adds a card whose key starts with `decision:`.
- **Q15** `--offline` with the same `DECISIONS.md`: output and state byte-identical to the same run without `DECISIONS.md`.
- **Q16** `local-ai` with `DECISIONS.md` missing, template only, an entry without `Why`, and a Latin-1 file: notice byte-identical to today, no decision part in the fake's user message.
- **Q17** hosted (fake fetch): the consent question names the entry; No -> no request; Yes -> the body has `decision`, and a reply question with `source.path` `DECISIONS.md` is asked.
- **Q18** `seance review` of a due `decision:` card: stored question, choices reshuffled, no factory call.
