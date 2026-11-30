# Design: web app (Task 9)

The page is a thin React shell over pure modules. Pure web logic lives in `apps/web/src/lib/` (no React, no DOM globals except in `api.ts` and `storage.ts`), the quiz assembly rule in core. Reused from core as they are: `API_LIMITS`, the request and response schemas, `ApiErrorSchema`, `parseQuizResponse`, `parseGradeResponse`, `QuizItemSchema`, `AI_LIMITS`, `generateStructuralQuestions`, `fillQuiz`, `keywordGrade`, `toPlainText`, `reorderChoices`, `finishSession`, `qualityFor`, `DEFAULT_PASS_MARK`, `quizSeed`, `cardKey`, `applyQuizResult`, `applyReviewResult`, `dueCards`, `nextDueDate`, `ReviewCardSchema`, `SeanceStateSchema`, `emptyState`, `STATE_LIMITS`, `MAX_REVIEW_PER_SESSION`, `SERVED_BY_QUIZ`, `SERVED_BY_GRADE`. Defaults D1-D3 of `requirements.md` are written in; a changed decision touches only the places marked with its id.

## Data flow
```mermaid
flowchart LR
  S[Summon: demo or paste] -->|checkPaste, consent D1| ST[POST /api/structure]
  ST -->|StructureResponseSchema| M[Structure map screen]
  M -->|Summon the questions| Q[POST /api/quiz]
  Q -->|parseQuizResponse| A[assembleQuiz]
  Q -.->|any failure| A
  A --> QZ[Quiz: answer flow]
  QZ -->|explain| G[POST /api/grade]
  G -.->|any failure| K[keywordGrade]
  QZ --> R[Results: finishSession, applyQuizResult]
  R --> LS[(localStorage seance:v1:*)]
  LS --> RV[Review: dueCards, applyReviewResult]
```

## Dependencies (approved by Vedant Nov 30; exact versions, nothing else)
`apps/web/package.json` dependencies: `react` 19.3.1, `react-dom` 19.3.1, `class-variance-authority` 0.7.1, `clsx` 2.1.1, `tailwind-merge` 3.7.1, `@radix-ui/react-slot` 1.5.0 (plus the existing `@seance/core`, `@seance/ai` links). devDependencies: `vite` 8.3.8, `@vitejs/plugin-react` 6.3.0, `tailwindcss` 4.3.5, `@tailwindcss/vite` 4.3.5, `@types/react` 19.3.0, `@types/react-dom` 19.3.0. Not used: the `shadcn` CLI, `cn`, `lucide-react`, `tw-animate-css`, jsdom, testing-library, a router, a Markdown renderer. Install with `npx -y npm@11.21.3 install`; then list every package that is new in `package-lock.json`, check its publish date (`npm view <name>@<version> time --json`), pin any transitive package published in the last 7 days to an older version with root `overrides`, re-install, `npm audit` (0 high).

## Core changes (keep Babel out of the browser bundle)
`@seance/core` has one entry; `structure-map.ts` imports `@babel/parser` and `@babel/types`, and Babel-free modules the web needs import values from it (`normalisePath` in `api-schemas.ts`, `api-client.ts`, `ai-prompts.ts`; `MAX_MENTIONED_NAMES` in `structural-questions.ts`, which `quiz-cards.ts`, `quiz-session.ts` and `ai-check.ts` import for `fnv1a32`). A bundler must keep a CommonJS module with unknown side effects, so today the web bundle would carry Babel. Changes, no behaviour change:
1. New `packages/core/src/map-basics.ts` with `normalisePath`, `MAP_LIMITS`, `MAX_MENTIONED_NAMES`, `UNKNOWN_SUPERCLASS` moved verbatim. `structure-map.ts` imports them and re-exports them; `structural-questions.ts`, `api-schemas.ts`, `api-client.ts`, `ai-prompts.ts` import them from `./map-basics.js`. `index.ts` exports stay the same names.
2. `"sideEffects": false` in `packages/core/package.json` (every core module is pure; the guard script is a string).
3. `index.ts` also exports `fnv1a32` (from `structural-questions.ts`) and the new `assembleQuiz`, `QUIZ_SIZE`, `AssembledQuiz`.
4. Guard test `packages/core/src/browser-safe.test.ts`: reads every non-test `.ts` in `packages/core/src/` (not `test-support/`); only `structure-map.ts` may contain `from "@babel/`; no file other than `structure-map.ts` may have a non-`type` import from `"./structure-map.js"`; no file may import `node:` outside a string (check: no line starting with `import` that contains `"node:`).
5. (changed after review) New `packages/core/src/stored-schemas.ts` (zod and `SERVED_BY_QUIZ` only, so it passes the browser-safe guard): `LastResultSchema`, `ConsentSchema`, `LastResult`, `STORED_LIMITS`; exported from `index.ts`; example tests in `stored-schemas.test.ts`.

The web app never calls `buildStructureMap` (D2: the map comes from `/api/structure`). The built bundle is checked for Babel text (req 12.4).

## Types
```ts
// core/quiz-assembly.ts
export const QUIZ_SIZE = 5;
export interface AssembledQuiz {
  questions: QuizItem[];            // 0..5, unique ids, each passes QuizItemSchema
  servedBy: QuizResponse["servedBy"];
  model?: string;
  local: boolean;                   // true when built in the browser because the API failed
}
export function assembleQuiz(reply: QuizResponse | null, map: StructureMap, options: { seed: number; attempt: number }): AssembledQuiz;

// web/lib/api-reply.ts (pure)
export type ApiFailure =
  | { kind: "http"; status: number; code?: ApiErrorCode; retryAfterSec?: number }
  | { kind: "network" } | { kind: "timeout" } | { kind: "invalid-reply" } | { kind: "invalid-request" };
export type ApiReply = { ok: true; json: unknown } | { ok: false; failure: ApiFailure };
export function readApiReply(input: { status: number; text: string; retryAfter: string | null }): ApiReply;
export function parseRetryAfter(value: string | null): number | undefined;
export function failureMessage(failure: ApiFailure): string;
export function failureReason(failure: ApiFailure): string;

// web/lib/api.ts (I/O; fetch and timers injected)
export interface ApiDeps { fetch: typeof fetch; timeoutMs?: { structure: number; quiz: number; grade: number } }
export type ApiResult<T> = { ok: true; value: T } | { ok: false; failure: ApiFailure };
export function postStructure(files: SourceFile[], deps: ApiDeps): Promise<ApiResult<StructureMap>>;
export function postQuiz(files: SourceFile[], seed: number, attempt: number, deps: ApiDeps): Promise<ApiResult<QuizResponse>>;
export function postGrade(item: QuizItem, answer: string, deps: ApiDeps): Promise<ApiResult<GradeResponse>>;

// web/lib/paste.ts (pure)
export type PasteCheck =
  | { ok: true; file: SourceFile; kb: number }
  | { ok: false; error: "empty" | "name" | "extension" | "too-large"; message: string };
export function checkPaste(name: string, content: string): PasteCheck;

// web/lib/stored-state.ts (pure)
export const STORAGE_KEYS = { state: "seance:v1:state", lastResult: "seance:v1:last-result", consent: "seance:v1:consent" } as const;
export interface StoredLoad { state: SeanceState; status: "ok" | "empty" | "reset"; dropped: number }
export function parseStoredState(raw: string | null): StoredLoad;
// (changed after review) the schemas and the LastResult type live in core (core/stored-schemas.ts):
//   export const STORED_LIMITS = { maxLastResultBytes: 2048, maxConsentBytes: 1024 } as const;
//   export const LastResultSchema = z.strictObject({ ... });  export type LastResult = z.infer<typeof LastResultSchema>;
//   export const ConsentSchema = z.strictObject({ pastedCode: z.literal("dont-ask"), at: IsoUtc });
// stored-state.ts re-exports `LastResult` as a type and calls `safeParse` on them (no zod import in the web package).
export function parseLastResult(raw: string | null): LastResult | undefined;
export function consentJson(now: Date): string;
export function parseConsent(raw: string | null): boolean;

// web/lib/storage.ts (I/O)
export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
export interface SafeStorage { read(key: string): string | null; write(key: string, value: string): boolean; remove(key: string): boolean }
export function safeStorage(get: () => StorageLike | undefined): SafeStorage; // every call in try/catch

// web/lib/answer-flow.ts (pure)
export type GradedBy = { servedBy: GradeResponse["servedBy"]; model?: string; local: boolean };
export type Reveal =
  | { kind: "choice"; choiceIndex: number; correct: boolean; correctIndex: number }
  | { kind: "graded"; answer: string; score: number; rough: boolean; feedback: string; gradedBy: GradedBy };
export type FlowPhase = "asking" | "grading" | "revealed" | "done";
export interface AnswerFlow {
  readonly items: readonly QuizItem[];
  readonly index: number;              // current question
  readonly phase: FlowPhase;
  readonly pendingAnswer?: string;     // set in "grading"
  readonly outcomes: readonly AnswerOutcome[];
  readonly reveals: readonly Reveal[];
}
export type FlowAction =
  | { type: "choose"; index: number }
  | { type: "submit"; answer: string }
  | { type: "graded"; score: number; rough: boolean; feedback: string; gradedBy: GradedBy }
  | { type: "next" };
export const MAX_FLOW_ITEMS = 20;
export function startFlow(items: readonly QuizItem[]): AnswerFlow;
export function flowReducer(flow: AnswerFlow, action: FlowAction): AnswerFlow;
export function toSession(flow: AnswerFlow): QuizSession;

// web/lib/question-target.ts (pure)
export interface TargetEntry { kind: "function" | "class" | "method"; name: string; className?: string; line: number; anchorId: string }
export interface QuestionTarget { path: string; anchorId: string; entry?: TargetEntry }
export function entryAnchorId(path: string, key?: string): string;
export function questionTarget(item: QuizItem, map: StructureMap): QuestionTarget | undefined;

// web/lib/display.ts (pure)
export function displayText(text: string, maxChars?: number): string;
export function localDate(date: Date): string;           // YYYY-MM-DD in local time
export function plural(n: number, one: string, many: string): string; // "1 file", "2 files"
export function mapCounts(map: StructureMap): { files: number; functions: number; classes: number; imports: number; exports: number };
export function servedByLine(quiz: Pick<AssembledQuiz, "servedBy" | "model" | "local">): string;
export function gradedByLine(by: GradedBy, rough: boolean): string;

// web/lib/theme.ts (pure)
export const THEME: Record<"background" | "surface" | "foreground" | "muted" | "accent" | "accentForeground" | "danger" | "success" | "border", `#${string}`>;
export function contrastRatio(a: `#${string}`, b: `#${string}`): number; // WCAG 2 formula

// web/lib/utils.ts
export function cn(...inputs: ClassValue[]): string; // twMerge(clsx(inputs))
```

## Quiz assembly (core, req 3.5, open question 12)
`structural` = `generateStructuralQuestions(map, { count: QUIZ_SIZE, seed, attempt })`, each turned into `{ ...q, origin: "structural" }` and kept when it passes `QuizItemSchema`.
- `reply === null` -> `{ questions: structural, servedBy: "structural", local: true }`.
- `reply.questions.length >= 5` -> first 5, `servedBy` and `model` of the reply, `local: false`.
- 1..4 -> `fillQuiz(reply.questions, generateStructuralQuestions(...))`, reply's `servedBy`/`model`, `local: false`.
`parseQuizResponse` already returns `null` for zero valid questions, so the caller passes `null` for any failure.

## Reply reading (req 8.4, 8.5)
`readApiReply({ status, text, retryAfter })`:
1. UTF-8 bytes of `text` over 262 144: status 200 -> `invalid-reply`; else `http` with the status and no code.
2. Status 200: `JSON.parse` -> `{ ok: true, json }`; a parse error -> `invalid-reply`.
3. Any other status: `http` failure with `status`, `code` when `JSON.parse(text)` passes `ApiErrorSchema` (else no code), and for 429 `retryAfterSec = parseRetryAfter(retryAfter)`. Never throws.
`parseRetryAfter`: trimmed value matching `^\d{1,9}$`; 0 -> `undefined`; above 3 600 -> 3 600; anything else (HTTP dates included) -> `undefined`.
`api.ts`: builds the body, checks it with the request schema and `TextEncoder` length <= 102 400 (else `invalid-request`, no fetch), `fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body, credentials: "same-origin", redirect: "error", cache: "no-store", signal })`; an `AbortController` fires after the timeout (`timeout`); any other throw -> `network`. On `ok`, structure -> `StructureResponseSchema.safeParse(json)`, quiz -> `parseQuizResponse(json, files.map(f => f.path))`, grade -> `parseGradeResponse(json)`; `null`/failure -> `invalid-reply`. Timeouts default `{ structure: 15 000, quiz: 30 000, grade: 30 000 }`.

## Failure messages (req 8.5)
| failure | `failureMessage` | `failureReason` |
|---|---|---|
| `invalid-request` | `This request is not valid and was not sent. Reload the page and try again.` | `invalid request` |
| http 400, 415 | `The Seance API could not read the request. Reload the page and try again.` | `HTTP {s}` |
| http 413 | `That is more than 100 KB of code. Paste a smaller file.` | `HTTP 413` |
| http 422 | `This code is too large or unusual to map. Try a smaller file.` | `HTTP 422` |
| http 429 with n | `The spirits need a rest. Try again in {n} {second\|seconds}.` | `rate limited` |
| http 429 without n | `The spirits need a rest. Try again in a minute.` | `rate limited` |
| other http 400..499 | `The Seance API is not available here (HTTP {s}). Run the app with netlify dev or use the deployed site.` | `HTTP {s}` |
| any other status | `Something went wrong on our side (HTTP {s}). Try again later.` | `HTTP {s}` |
| `network` | `Could not reach the Seance API. Check your connection and try again.` | `network` |
| `timeout` | `The spirits took too long to answer. Try again.` | `timeout` |
| `invalid-reply` | `The Seance API sent a reply we could not read. Try again later.` | `invalid reply` |

## Paste check (req 2.3)
In order: `content.trim() === ""` -> `empty`, `Paste some code first.`; `name.trim()` not 1..100 chars or not matching `^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$` -> `name`, `Use a file name like snippet.ts or src/app.tsx (letters, digits, . _ - and /).`; lower-cased extension not in `.js .jsx .mjs .cjs .ts .tsx .mts .cts` -> `extension`, `The spirits read only JavaScript and TypeScript files (.js, .jsx, .mjs, .cjs, .ts, .tsx, .mts, .cts).`; worst-case body `JSON.stringify({ files: [file], seed: API_LIMITS.maxSeed, attempt: API_LIMITS.maxAttempt })` over 102 400 UTF-8 bytes -> `too-large`, `Your code is {ceil(bytes / 1024)} KB with the request around it; the limit is 100 KB.` Else `ok` with `file = { path: name.trim(), content }` (content unchanged) and `kb = ceil(contentBytes / 1024)`; `QuizRequestSchema` accepts `{ files: [file], seed: 0, attempt: 0 }` (W3).

## Stored state (req 9)
`parseStoredState(raw)`: `null` -> `{ state: emptyState(), status: "empty", dropped: 0 }`; over 262 144 UTF-8 bytes, a `JSON.parse` error or a `SeanceStateSchema` failure -> `{ emptyState(), "reset", 0 }`; else `state = { schemaVersion: 1, cards }` with only the cards that pass `ReviewCardSchema` (other keys such as `lastSync` dropped), `dropped` = cards left out, status `ok`. The schema already rejects more than 200 cards. (changed after review) The kept cards are passed to `Object.fromEntries` (never `cards[key] = ...` on a `{}`), so no key can replace the prototype. `SeanceStateSchema`'s output has no `__proto__` key (zod 4.6.7 drops it), so `dropped` starts at (number of own keys of the raw `cards`) minus (number of keys in the schema output), which counts such a card. `parseLastResult`: over 2 048 bytes, not JSON or failing the strict `LastResultSchema` (`at` ISO datetime, `score` 0..1, `servedBy` in `SERVED_BY_QUIZ`, `model` 1..200 chars optional, `questions` int 1..10, `missed` int 0..10, `source` `demo`/`paste`) -> `undefined`. `parseConsent`: over 1 024 bytes or failing the strict `ConsentSchema` -> `false`. (changed after review) Both schemas are in core as zod schemas (`z.strictObject`; `at` is `z.string()` matching `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$` and `Date.parse` finite, as the hand-written check was); the byte caps stay in the web code because they apply to the raw text. Writes: `JSON.stringify(state)` of `applyQuizResult(...).state` / `applyReviewResult(...)` (their caps hold with `serializeState`'s indent, so the compact form fits too).

## Answer flow (req 4, 6.2)
`startFlow(items)`: 1..20 items, each passes `QuizItemSchema`, unique ids, else `RangeError`; `{ index: 0, phase: "asking", outcomes: [], reveals: [] }`. `flowReducer` never throws and returns the **same object** for any action that does not fit:
- `choose`: phase `asking`, current item not `explain`, `index` integer in its choices -> outcome `{ questionId: item.id, kind: "choice", choiceIndex, correct }`, reveal, phase `revealed`.
- `submit`: phase `asking`, current item `explain`, `answer.trim()` non-empty and at most 2 000 chars -> phase `grading`, `pendingAnswer = answer`.
- `graded`: phase `grading`, `score` finite in [0, 1], `feedback` a string (cut to 500 chars) -> outcome `{ kind: "graded", score, rough }`, reveal with `pendingAnswer`, phase `revealed`, `pendingAnswer` removed.
- `next`: phase `revealed` -> `index + 1`, phase `asking`, or `done` when every item has an outcome.
`toSession(flow)`: `{ questions: items, outcomes }`; `RangeError` unless phase `done`. The grade request runs in the component between `submit` and `graded`: `postGrade`, else `keywordGrade(item.rubric, answer)` with `rough: true`, `gradedBy: { servedBy: "keyword", local: true }`.
Quiz items: `assembleQuiz(...).questions` (retake, D3: each through `reorderChoices(q, attempt + 1)`). Review items: `{ ...reorderChoices(card.question, card.reviews + 1), id: key }` for each `dueCards(...)` entry (card keys are unique; stored question ids may repeat); outcomes go to `applyReviewResult` as `{ key: outcome.questionId, outcome }`.
Results: `finishSession(toSession(flow), { mode: "soft", passMark: DEFAULT_PASS_MARK })`, then `applyQuizResult(state, { quizId: null, summary, session, today: localDate(now), at: now.toISOString(), source: quiz.servedBy === "structural" ? "structural" : "hosted" })`.

## Question targets (req 3.2, 4.2)
`entryAnchorId(path, key)` = `"map-" + fnv1a32(path + "\n" + (key ?? "")).toString(16).padStart(8, "0")`. Keys: `function:{name}`, `class:{name}`, `method:{Class}.{name}`.
`questionTarget(item, map)`: file = the map file whose `path` equals `normalisePath(item.source.path)`; none -> `undefined`. Declarations: the file's functions, classes and class methods with their lines. (1) When `item.source.line` is an integer >= 1, the declaration with the largest `line` <= it (ties: function, then class, then method, then map order). (2) Else, or when none is at or above the line: the first backticked word of `item.prompt` (`` /`([^`]+)`/g ``) equal to a function or class name, or to `Class.method` / a method name. (3) Else no `entry`. Result `{ path, anchorId: entryAnchorId(path), entry? }`.

## Display text, theme, source guard (req 10, 11)
`displayText(text, maxChars)` = `toPlainText(text, { keepNewlines: true, maxChars })`. React escapes `<` and `&`; `displayText` removes ANSI escapes, control and bidi characters so names cannot reorder text. Used for every text of req 10.1 at render time.
`THEME` (dark, one accent): background `#0b0a10`, surface `#16141f`, foreground `#ece8f4`, muted `#a49cb5`, accent `#ff8a3d` (pumpkin), accentForeground `#0b0a10`, danger `#ff7a7a`, success `#7ee0a1`, border `#2a2638`. `src/index.css`: `@import "tailwindcss";` and an `@theme` block with `--color-{name}: {hex};` (kebab-case names) for each THEME entry; system font stack, no web fonts. Focus ring: `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent` on every control.
Source guard (`apps/web/test/source-guard.test.ts`, node): walks `apps/web/src/` and `apps/web/index.html`; fails on the strings of req 10.2; fails when a `src/lib/` file other than `api.ts` and `storage.ts` contains `window.`, `document.`, `localStorage` or `fetch(`; fails when a `src/lib/` file imports `react`. A second test reads `src/index.css` and checks each THEME value appears as `--color-{kebab-name}: {hex}`.

## Screens (thin; `src/screens/*-screen.tsx`, `src/components/`)
(changed after review) Review fixes in the components. `main.tsx` renders `<ErrorBoundary><App /></ErrorBoundary>`; `components/error-boundary.tsx` is a class component (`getDerivedStateFromError` sets `failed`) whose fallback `ErrorFallback({ onReset })` shows `Something went wrong. Reload the page, or press the button to start again.` and a `Start again` button; the error is neither shown nor logged. `choice-list.tsx` renders choices with `aria-disabled={locked}` (no `disabled`), `onClick` a no-op while locked, no dimming. `question-view.tsx` moves focus to the `Next` button (a ref) when `flow.phase` becomes `revealed`, in addition to focusing the heading when the question changes. `consent-panel.tsx` is `role="dialog"` with `aria-labelledby="consent-title"`; its heading has `tabIndex={-1}` and takes focus on mount; `summon-screen.tsx` returns focus to the `Summon` button on `Cancel`. `lib/screen-guard.ts` (pure, generic): `createScreenGuard(initial)` returns `{ move(next), ticket(), isCurrent(ticket) }`; `move` counts a change only when `next` differs from the current screen; `ticket()` returns the current change count; `isCurrent(ticket)` is true when no change happened since. `App.tsx` keeps one guard, routes every screen change through `move`, takes a ticket before each `await` (`startRun`, `summonQuestions`) and returns after the `await` (once `busy` is cleared) when `isCurrent(ticket)` is false.

`App.tsx` holds `screen`, the current run (`source`, `files`, `map`, `quiz`, `flow`, `attempt`, `summary`, `saveNote`), the loaded stored state and `SafeStorage` (`safeStorage(() => globalThis.localStorage)`). UI kit in `src/components/ui/`: `button.tsx` (cva variants `default`, `secondary`, `ghost`; `asChild` via `Slot`), `card.tsx`, `badge.tsx`, `textarea.tsx`, `input.tsx`; shared components `top-bar.tsx`, `consent-panel.tsx`, `grounded-in.tsx`, `question-view.tsx` (used by Quiz and Review). Demo: `src/demo/demo-files.ts` imports the 4 fixture files with `?raw` (`../../../../packages/core/fixtures/project/src/*.ts?raw`) as `DEMO_FILES: SourceFile[]` with paths `src/index.ts`, `src/logger.ts`, `src/math.ts`, `src/user-service.ts`, and `src/demo/PROJECT.md?raw` as `DEMO_PROJECT_MD`. `tsconfig.app.json`: extends the base, overrides `module: "ESNext"`, `moduleResolution: "Bundler"`, `lib: ["ES2023", "DOM", "DOM.Iterable"]`, `types: ["vite/client"]`, `jsx: "react-jsx"`, `noEmit`, `include: ["src"]`. `tsconfig.check.json` adds `vite.config.ts` and `test/**/*.ts`. Relative imports in `src/` use `.js` extensions.

## Bundle check (req 12.4)
`apps/web/scripts/check-bundle.mjs` (Node, no deps): reads every `.js` in `apps/web/dist/assets/`; exits 1 with the file name when one contains `This experimental syntax requires enabling`; else prints `web bundle: {k} JS files, {n} KB` and exits 0. (changed after review) The text is the `BABEL_MARKER` constant of the script. `apps/web/test/bundle-marker.test.ts` reads that constant from the script source (regex on `const BABEL_MARKER = "..."`) and checks that the file `require.resolve("@babel/parser")` points to (`node_modules/@babel/parser/lib/index.js`) contains it; a Babel update that rewords the message fails the test instead of silently disabling the check.

## Correctness properties (fast-check, pure functions only)
| # | Function | Property |
|---|---|---|
| W1 | `assembleQuiz` (core) | For any reply (`null`, or a `QuizResponse` with 1..10 items from `arb-quiz`'s item generator re-pathed into the map) and a map from `arbProject`: at most 5 questions, ids unique, every question passes `QuizItemSchema`; `reply === null` <=> `local`; `null` gives `servedBy: "structural"` and only `origin: "structural"`; a reply with >= 5 gives exactly its first 5. |
| W2 | `readApiReply` | Never throws for any int status 100..599, any string and any `retryAfter`; `ok` only when status is 200 and the text is JSON; a 429 failure's `retryAfterSec` is `undefined` or an int 1..3 600. |
| W3 | `checkPaste` | Never throws; when `ok`, `QuizRequestSchema` accepts `{ files: [file], seed: 4 294 967 295, attempt: 1 000 }` and its JSON is at most 102 400 bytes; for a valid name, `too-large` <=> that worst-case body is over 102 400 bytes. |
| W4 | `failureMessage`, `failureReason` | For any failure (status any int 100..599, any code, `retryAfterSec` 1..3 600 or absent): non-empty, at most 200 chars, no `{`, `undefined` or `NaN`; a 429 with n contains `String(n)`. |
| W5 | `parseRetryAfter` | Never throws; result `undefined` or an int 1..3 600; for any int d 1..3 600 written as digits (with spaces around), the result is d. |
| W6 | `parseStoredState` | Never throws for any string or `null`; every kept card passes `ReviewCardSchema`; at most 200 cards; `parseStoredState(JSON.stringify(r.state))` gives the same state with `dropped: 0` and status `ok` (round trip). |
| W7 | `flowReducer` | For any 1..8 valid items (web generator: `mcq`, `what-if` and `explain` items with unique ids) and any sequence of 0..40 actions (valid and invalid): never throws; `outcomes.length === reveals.length <= items.length`; `outcomes[i].questionId === items[i].id`; phase `done` <=> every item has an outcome; an action that does not fit returns the same object; replaying "answer then next" for each item always reaches `done`, and `toSession` then passes `finishSession`. |
| W8 | `questionTarget` | Never throws for any item and any map from the web generators (`apps/web/src/lib/test-support/arb.ts`: 0..4 `FileEntry`s with 0..5 functions and classes, names from a small alphabet; web tests do not import core's `test-support/`); `undefined` <=> the normalised path is not a map file; an `entry` always names a declaration of that file with that line; same input gives the same output. |
| W9 | `displayText` | For any string: the result has no char in `[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c\u2028\u2029]`, and `displayText(displayText(s)) === displayText(s)`. |
| W10 | `parseLastResult`, `parseConsent` | Never throw for any string or `null`; a value that passes is re-read equal after `JSON.stringify`. |
| W11 | `createScreenGuard` (changed after review) | For any list of `move` calls after a ticket: `isCurrent(ticket)` is true <=> no call changed the screen (a call with the current screen is not a change, a move away and back is). |

## Example tests (exact values)
- X1 `failureMessage`: `{ kind: "http", status: 429, retryAfterSec: 12 }` -> `The spirits need a rest. Try again in 12 seconds.`; with 1 -> `... in 1 second.`; without -> `... in a minute.`; `{ kind: "http", status: 404 }` -> `The Seance API is not available here (HTTP 404). Run the app with netlify dev or use the deployed site.`; `failureReason({ kind: "http", status: 503 })` -> `HTTP 503`.
- X2 `parseRetryAfter`: `"12"` -> 12; `" 7 "` -> 7; `"0"` -> `undefined`; `"99999"` -> 3 600; `"abc"`, `""`, `null`, `"Wed, 21 Oct 2026 07:28:00 GMT"` -> `undefined`.
- X3 `readApiReply`: `{ status: 200, text: '{"a":1}' }` -> ok `{ a: 1 }`; `{ status: 200, text: "<html>" }` -> `invalid-reply`; `{ status: 413, text: '{"error":{"code":"payload_too_large","message":"x"}}' }` -> http 413 with code `payload_too_large`; `{ status: 429, text: "Too Many Requests", retryAfter: "30" }` -> http 429, no code, `retryAfterSec: 30`.
- X4 `checkPaste`: `("snippet.ts", "export const a = 1;\n")` -> ok, path `snippet.ts`, kb 1; `("notes.txt", "x")` -> `extension`; `("../a.ts", "x")` -> `name`; `("a.ts", "  \n")` -> `empty`; `("snippet.ts", "a".repeat(102_400))` -> `too-large` with message `Your code is 101 KB with the request around it; the limit is 100 KB.` (79 bytes of JSON around it); `("snippet.ts", "a".repeat(102_300))` -> ok, kb 100.
- X5 `parseStoredState`: `null` -> `empty`, 0 cards; `"{"` -> `reset`; a state with card `exports:0000abcd` = `{ ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01", concept: "exports", question: <valid mcq item>, addedAt: "2026-11-30", reviews: 0 }` and card `x` = `{ ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-12-01" }` -> `ok`, 1 card (`exports:0000abcd`), `dropped: 1`; a string of 262 145 bytes -> `reset`.
- X6 `flowReducer`: items `[mcq (answerIndex 1, 3 choices), explain]`: `choose 0` -> `revealed`, reveal `{ correct: false, correctIndex: 1 }`; `choose 1` again -> same object; `next`; `submit "  "` -> same object; `submit "it adds two numbers"` -> `grading`; `graded { score: 0.6, rough: true, feedback: "ok", gradedBy: { servedBy: "keyword", local: true } }` -> `revealed`; `next` -> `done`; `finishSession(toSession(flow), { mode: "soft", passMark: 0.7 })` -> score 0.3, `understood: false`, reason `soft-below`.
- X7 `questionTarget`: map with file `src/math.ts` holding functions `add` (line 1) and `mul` (line 5): item with source `{ path: "src/math.ts", line: 6 }` -> entry `{ kind: "function", name: "mul", line: 5 }`; no line and prompt ``What does `add` return?`` -> `add`; path `src/other.ts` -> `undefined`; `entryAnchorId("src/math.ts")` matches `^map-[0-9a-f]{8}$`.
- X5b (changed after review) `parseStoredState` of a state whose `cards` hold the key `__proto__` and one valid key (both valid cards): `Object.getPrototypeOf(state.cards) === Object.prototype`, `Object.keys(state.cards)` is the valid key only, `dropped` 1.
- X14 (changed after review) markup checks with `react-dom/server` `renderToStaticMarkup` (no DOM): `ChoiceList` after an answer has no `disabled` attribute and has `aria-disabled="true"` on every choice; `ConsentPanel` has `role="dialog"`, `aria-labelledby="consent-title"` and a heading `id="consent-title"` with `tabindex="-1"`; `ErrorFallback` shows the message text and a `Start again` button.
- X8 `displayText("a\u202Eb\x1b[31mc")` -> `abc`; `displayText("line1\r\nline2")` -> `line1\nline2`.
- X9 `localDate(new Date(2026, 11, 3, 23, 30))` -> `2026-12-03`; `plural(1, "file", "files")` -> `1 file`; `servedByLine({ servedBy: "gemini", model: "gemini-2.5-flash-lite", local: false })` -> `Questions by Gemini (gemini-2.5-flash-lite)`; `{ servedBy: "structural", local: true }` -> `Questions from the code structure (Seance API unreachable)`; `gradedByLine({ servedBy: "keyword", local: true }, true)` -> `rough keyword grade`.
- X10 `assembleQuiz(null, demoMap, { seed: 1, attempt: 0 })` (demo map built with `buildStructureMap` in the test) -> 1..5 questions, all `origin: "structural"`, `local: true`; a reply with 7 valid items -> its first 5 ids in order.
- X11 `api.ts` with a fake `fetch`: `postQuiz` with a body over 102 400 bytes -> `invalid-request` and `fetch` never called; a fetch that never resolves with `timeoutMs.quiz = 10` -> `timeout`; a fetch that rejects with `TypeError` -> `network`; a 200 reply whose question points at an unsent path -> `invalid-reply`. `safeStorage` with a storage whose `setItem` throws -> `write` returns `false`.
- X12 `contrastRatio(THEME.foreground, THEME.background)`, `(THEME.muted, THEME.background)`, `(THEME.accent, THEME.background)`, `(THEME.accentForeground, THEME.accent)`, `(THEME.danger, THEME.surface)` are each >= 4.5; `contrastRatio("#000000", "#ffffff")` is 21 (to 2 decimals).
- X13 Demo files: `DEMO_FILES` has 4 files, passes `StructureRequestSchema` and `QuizRequestSchema`, and its quiz body is at most 102 400 bytes.
