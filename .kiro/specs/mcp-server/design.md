# Design: `seance mcp` and the Seance power (Task 11)

## Verified Kiro facts (kiro.dev, read Dec 1 2026)
- **MCP config** (https://kiro.dev/docs/mcp/configuration/): workspace file `.kiro/settings/mcp.json`, user file `~/.kiro/settings/mcp.json`, workspace wins on merge. Local server fields: `command` (required), `args`, `env`, `disabled` (default false), `autoApprove` (tool names, `"*"` for all), `disabledTools`. No `cwd` field is documented. Priority: agent `mcpServers` > workspace > user. Files hot-reload on save.
- **Agent config** (https://kiro.dev/docs/custom-agents/configuration-reference/): `tools` uses `@server` for all tools of a server and `@server/tool` for one; `@mcp` for all MCP tools. `includeMcpJson: true` adds the servers of both mcp.json files; `includePowers` auto-includes IDE-installed powers. `mcpServers` in the agent can define servers inline. Permission capability `mcp` matches `server/tool`.
- **Power format** (https://kiro.dev/docs/powers/create/, https://kiro.dev/docs/powers/): a power follows the Agent Plugins spec. Required: `plugin.json` with `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name` (kebab-case), `version`, `description`, `author.name`, `keywords` (activation). Optional: `homepage`, `repository`, `license`; `skills/<name>/SKILL.md` with front matter `name`, `description`; `mcp.json` at the root with `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and `mcpServers.<name>.{type: "stdio", command, args, env}`; `dev.kiro/INSTRUCTIONS.md` (overview) and `dev.kiro/steering/`. On install Kiro namespaces server names: `supabase-local` in power `supabase` becomes `power-supabase-supabase-local`, so ours becomes `power-seance-seance`. Local install: Powers panel, Add Custom Power, Import power from a folder.
- The steering's `packages/power` list (`plugin.json`, `skills/`, `mcp.json`) agrees with the docs; we add the optional `dev.kiro/INSTRUCTIONS.md` (open question 13).
- **SDK** (`node_modules/@modelcontextprotocol/sdk` 1.32.2, `dist/esm/server/mcp.d.ts`): `new McpServer(info, { maxToolInputElements })` caps array elements plus object members of one `tools/call` payload. Tools via `registerTool(name, { description, inputSchema, annotations }, handler)`. Client: `@modelcontextprotocol/sdk/client/index.js` + `client/stdio.js`; in-process tests: `@modelcontextprotocol/sdk/inMemory.js` (`InMemoryTransport.createLinkedPair()`).

## Modules
```
packages/core/src/mcp-tools.ts    MCP_LIMITS, MCP_TOOL_NAMES, input schemas, MCP_ERRORS, fitList, capJsonText, toolText
packages/core/src/mcp-quiz.ts     McpQuizStore: openQuiz, submitAnswer, pruneStore, publicQuestion (pure, clock and ids passed in)
packages/core/src/mcp-views.ts    projectContextView, dueReviewsView, decisionsView (pure, from data already read)
packages/cli/src/quiz-input.ts    choosePaths, readMap, usable (moved from commands/quiz.ts, unchanged)
packages/cli/src/mcp-handlers.ts  createMcpHandlers(root, deps): one async function per tool -> ToolReply
packages/cli/src/mcp-server.ts    createSeanceMcpServer(handlers, version): McpServer with 5 tools, stderr log line
packages/cli/src/commands/mcp.ts  runMcp(options, deps): --dir, resolveRoot, connect StdioServerTransport
packages/power/                   plugin.json, mcp.json, skills/quiz-me/SKILL.md, dev.kiro/INSTRUCTIONS.md
.kiro/settings/mcp.json           this repo's registration (dogfooding)
```
Handlers never touch the SDK; the server maps `ToolReply` to `{ content: [{ type: "text", text }], isError? }`.

## Types (core)
```ts
export const MCP_LIMITS = {
  maxOutputBytes: 65_536, maxProjectBytes: 32_768, maxProjectReadBytes: 1_048_576,
  maxSessions: 4, sessionIdleMs: 3_600_000, maxDue: 20, defaultDecisions: 3, maxDecisions: 10,
  maxQuestionIdChars: 200, maxChoiceIndex: 9, maxToolInputElements: 64, maxSummaryPaths: 20,
} as const;
export const MCP_TOOL_NAMES = ["get_project_context", "get_due_reviews", "get_decisions", "start_quiz", "submit_answer"] as const;
export type McpErrorCode = "invalid-input" | "state-invalid" | "unknown-quiz" | "wrong-question" | "bad-answer" | "output-too-large" | "internal";
export type ToolReply = { ok: true; text: string } | { ok: false; code: McpErrorCode; text: string };

export interface PublicQuestion { id: string /* "q1".."qN" by position (changed after review) */; number: number; total: number; kind: "choice" | "explain"; concept: string; path: string | null; prompt: string; choices: { number: number; text: string }[] | null /* numbered from 1 (changed Dec 2 after manual test) */ }
export interface McpQuiz { id: string; session: QuizSession; pendingId: string | null; attempt: number; lastUsedMs: number }
export interface McpQuizStore { readonly quizzes: readonly McpQuiz[] }
export type SubmitInput = { quizId: string; questionId: string; choiceNumber?: number; choiceText?: string; text?: string; grade?: { score: number; feedback: string } };
export type SubmitResult =
  | { type: "error"; code: "unknown-quiz" | "wrong-question" | "bad-answer" | "invalid-input"; currentId?: string }
  | { type: "accepted"; store: McpQuizStore; reveal: Reveal; next: PublicQuestion | null; finished?: McpQuiz };
export type Reveal = { kind: "choice"; correct: boolean; answer: string } | { kind: "explain"; score: number; feedback: string; keyPoints: string[]; modelAnswer: string | null };

openQuiz(store, { id, nowMs, questions, pendingId, attempt }): { store; quiz: McpQuiz; first: PublicQuestion }  // prunes first; throws RangeError via startSession for 0 or >10 questions
submitAnswer(store, input, nowMs): SubmitResult   // prunes first; never mutates; explain needs input.grade (computed by the caller with keyword grading)
pruneStore(store, nowMs): McpQuizStore            // drops idle > 60 min, then least recently used beyond 4
publicQuestion(item, number, total): PublicQuestion  // whitelist copy, strings via toPlainText
fitList<T>(build: (items: T[], truncated: boolean) => unknown, items: T[], maxBytes): string  // longest prefix whose JSON fits
capJsonText(text, maxBytes): { text: string; truncated: boolean }  // cut so JSON.stringify(text) fits, no split surrogate
toolText(value): ToolReply  // JSON.stringify; over 64 KB -> output-too-large
```
Explain grading needs `keywordGrade` (core) plus the CLI's feedback text; `mcp-handlers.ts` grades through `createBackend("offline", …).grade` before calling `submitAnswer`, so the pure function stays free of grading rules and the CLI rules are reused unchanged.

## Outputs (JSON shapes, all strings through `toPlainText`)
- `get_project_context`: `{ project: { text, truncated } | null, note?, state: "ok" | "invalid", lastSync: string | null, pendingQuiz: { createdAt, files: string[], filesTruncated } | null, summary: string[], cards: { total, due, nextReview: string | null } }`
- `get_due_reviews`: `{ today, due: [{ key, concept, kind, path, prompt, choices, addedAt, dueAt, reviews }], truncated, invalid, nextReview, hint }`
- `get_decisions`: `{ total, entries: [{ date, task, title, built, stuck, options, chose, why, openQuestions }], truncated, note? }`
- `start_quiz`: `{ quizId, questionCount, summary: string[], question: PublicQuestion, how: "Ask the user this question, then call submit_answer with choiceNumber (1-based, as shown) or choiceText, or text for an explain question." }` (changed Dec 2 after manual test): the real text of `how` is in `mcp-handlers.ts` or `{ quizId: null, note }`
- `submit_answer`: `{ quizId, questionId, result: Reveal, next: PublicQuestion | null, final?: { score, passMark, gateLine, missedConcepts, cardsAdded, cardsNotAdded, firstReview, saved, note? } }`; percentages as integers (0-100).

## Flow of `start_quiz` and `submit_answer`
1. `start_quiz`: `readState` (invalid -> `state-invalid`), `choosePaths` (pending files, else `git ls-files` through `createGitRunner(root)`; a git failure is "nothing to quiz on"), `readMap`, structural backend `makeQuiz({ map, files, seed: quizSeed, attempt: readProgress().attempts })`, fall back to stored pending questions with `reorderChoices`, `usable` -> `openQuiz` with `deps.randomId()`.
2. `submit_answer`: schema, then exactly one of `choiceNumber` / `choiceText` / `text` (changed Dec 2 after manual test); a blank explain `text` scores 0 without the grader. For an explain question, grade the text by keywords first. `submitAnswer`. On `finished`: `readGate`, `finishSession`, enqueue the save: `readState` -> `saveWithRetry(root, read, s => applyQuizResult(s, record).state)`, keep the last `QuizApply` (as quiz.ts does), `formatQuizResult` gate line.
3. The store lives in a closure in `createMcpHandlers`; every call runs `pruneStore` with `deps.now()`.

## Errors (fixed messages, `isError: true`)
| code | text |
|---|---|
| invalid-input (also the reply to any unknown key in `submit_answer`: its SDK schema is loose, changed Dec 2 after review) | `seance: invalid input; send exactly one of choiceNumber (the 1-based number the user saw), choiceText (the exact choice text) or text (explain questions); choiceIndex is no longer accepted` |
| state-invalid | `seance: .seance/state.json is invalid; fix or delete it` |
| unknown-quiz | `seance: quiz not found or expired; call start_quiz` |
| wrong-question | `seance: answer question <currentId> first` (`<currentId>` is the opaque `q<position>`; changed after review) |
| bad-answer | `seance: use choiceNumber (1 to the number of choices) or choiceText (exact text of one choice) for a choice question and text for an explain question` |
| output-too-large | `seance: result too large` |
| internal | `seance: internal error` |

## Deps (cli)
```ts
export interface McpDeps { cwd: string; err: (line: string) => void; now: () => Date; randomId: () => string; git?: GitRunner; fs?: Partial<WriteOps> }
```
`commands/mcp.ts` passes `process.stderr` writes as `err`, `crypto.randomBytes(8).toString("hex")` prefixed `mq_`. No `out`: the command has nothing to print on stdout.

## Generated agent (core `init-templates.ts`, changed Dec 1: Task 11)
`tools: ["read", "@seance", "@power-seance-seance"]`, `includeMcpJson: true`, `includePowers: true`. Prompt lines: the five tools; the quiz flow of requirement 12.2; the fallback line kept. Summary tip of requirement 12.3 added to `init`'s tips.

## Power files
- `plugin.json`: fields of requirement 13.1; keywords `["seance", "quiz me", "quiz", "spaced repetition", "review", "understand code", "project context"]`.
- `mcp.json`: `{ "$schema": ".../mcp.schema.json", "mcpServers": { "seance": { "type": "stdio", "command": "npx", "args": ["-y", "seance-cli@0.1.0", "mcp"] } } }`.
- `skills/quiz-me/SKILL.md`: front matter + numbered steps of 13.3 (max 40 lines).
- `dev.kiro/INSTRUCTIONS.md`: 13.4.

## Correctness properties (fast-check, `packages/core`)
| # | Function | Property |
|---|---|---|
| M1 | `openQuiz`, `submitAnswer`, `publicQuestion` | For any question list and any sequence of operations (right, wrong, out of order, unknown id, wrong form, clock jumps), every returned value is free of the `answerIndex`/rubric/model answer of any question whose answer was not accepted in that same call; a `PublicQuestion` has exactly the whitelisted keys (changed after review: and no string value in any returned value, error text included, contains the correct choice text unless that text already appears in the question's prompt, and none contains the internal question id). |
| M2 | `submitAnswer` | A rejected call returns `type: "error"` and the caller's store is unchanged (deep-equal). |
| M3 | `submitAnswer` | A quiz of N questions finishes after exactly N accepted answers, `finished` appears once, and its outcomes equal folding `answerChoice`/`answerGraded` over the same answers (same `finishSession` summary as the CLI loop). |
| M4 | `pruneStore`, `openQuiz` | After any operation the store has at most 4 quizzes, none idle longer than 60 min at that time, and ids are unique. |
| M5 | `fitList` | Output is at most `maxBytes`, is valid JSON, keeps a prefix of the items, and `truncated` is true iff an item was dropped. |
| M6 | `capJsonText` | `JSON.stringify(result.text)` is at most `maxBytes`, `result.text` is a prefix of the input, no lone surrogate at the end, `truncated` iff shorter. |
| M7 | input schemas | Any input with an unknown key, a string over its cap, an int out of range or a wrong type fails; any input within caps passes. |
| M8 | `dueReviewsView` | For any cards record and date: at most 20 entries, no `answerIndex`/`rubric`/`modelAnswer` key anywhere, every string equals `toPlainText` of itself (idempotent), every path passes `isSafeRelativePath`. |
| M9 | `decisionsView` | For any `DecisionLog` and count 1..10: entries equal the last `count` entries reversed; serialized size within cap. |
| M10 | `toolText` | For any value, the text is at most 64 KB or the reply is `output-too-large`. |

## Example tests
- core: `publicQuestion` of a choice item has no `answerIndex`; wrong question id returns `wrong-question` with the current id; 5 accepted answers finish; a quiz idle 61 min is gone; `capJsonText` cuts a 40 KB string of `"` to fit 32 KB escaped.
- cli handlers (temp folder): `get_project_context` without PROJECT.md gives `project: null`; with a 100 KB PROJECT.md `truncated: true`; `get_due_reviews` with an invalid state gives `state-invalid`; `get_decisions` with 5 entries and `count: 2` gives the last two, newest first; `start_quiz` with a pending quiz uses its files; full quiz with 2 wrong answers adds 2 cards in one write (spy on `WriteOps`); a state change during the quiz is merged once; an injected `fetch`/client factory is never called; `process.stdout.write` spy is never called.
- server (`InMemoryTransport`): `listTools` returns the five names with read-only annotations; `{ count: 11 }` is rejected; an arguments object over 64 elements is rejected.
- integration (built CLI over stdio, SDK client): list tools, `start_quiz`, answer every question with `choiceNumber: 1`, final result `saved: true`, `.seance/state.json` parses with `SeanceStateSchema`.
- power and settings: `plugin.json` has the required fields and the schema URL; `mcp.json` args are `-y`, a pinned `name@x.y.z`, `mcp`; `SKILL.md` front matter has `name: quiz-me`; every tool name in `SKILL.md` and the tutor prompt is in `MCP_TOOL_NAMES`; `.kiro/settings/mcp.json` runs `packages/cli/dist/index.js mcp`.
