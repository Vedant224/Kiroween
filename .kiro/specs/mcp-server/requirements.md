# Requirements: `seance mcp` and the Seance power (Task 11)

Scope: a stdio MCP server inside the CLI (`seance mcp`) with five tools, its registration in this repo, the `seance-tutor` agent that `seance init` generates using those tools, and the Kiro power in `packages/power/`. Pure logic in `packages/core/src/` (`mcp-tools.ts`, `mcp-quiz.ts`, `mcp-views.ts`); I/O in `packages/cli/src/` (`commands/mcp.ts`, `mcp-server.ts`, `mcp-handlers.ts`, `quiz-input.ts`). Dependency `@modelcontextprotocol/sdk` 1.32.2 is already pinned in `packages/cli`; no other package is added.

## Glossary
- **Root**: the project folder, `--dir` (default: the current folder) resolved with `resolveRoot` once at start.
- **Tool result**: one MCP `text` content item holding compact JSON (design "Outputs"), or an error result with `isError: true`.
- **Quiz session**: an MCP quiz kept in the server's memory: quiz id, the `QuizSession` from core, the pending quiz id and attempt seen at start, last-activity time.
- **Public question**: a question without `answerIndex`, `rubric` or anything derived from them.
- **Fixed message**: one of the error texts in design "Errors"; never a stack, a zod issue list from our code, a path outside the root or file content.

## 1. Command and transport
1.1 THE SYSTEM SHALL add `seance mcp [--dir <folder>]` in `packages/cli/src/commands/mcp.ts`, wired in `packages/cli/src/index.ts`, that serves MCP over stdio (`StdioServerTransport`) with server name `seance` and the version from the CLI's `package.json`.
1.2 IF `--dir` is not a folder, THEN THE SYSTEM SHALL write `seance mcp: --dir is not a folder` to stderr and exit with code 1 before starting the transport.
1.3 THE SYSTEM SHALL resolve the root once at start; every file the tools read or write SHALL be read through `readExisting(root, …)` / written through `saveWithRetry(root, …)` with a relative path that passes `isSafeRelativePath`.
1.4 WHILE the server runs, THE SYSTEM SHALL write nothing to stdout except MCP protocol messages; diagnostics SHALL go to stderr, at most one line per tool call (tool name, ok/error code, ms), never arguments, answers, code or file text.
1.5 THE SYSTEM SHALL make no network request: no AI chain, no hosted API, no `fetch`.
1.6 THE SYSTEM SHALL create the server with `maxToolInputElements: 64`.
1.7 WHEN stdin closes, THE SYSTEM SHALL exit with code 0; open quiz sessions are lost and nothing is written for them.

## 2. Tools and inputs
2.1 THE SYSTEM SHALL register exactly the tools `get_project_context`, `get_due_reviews`, `get_decisions`, `start_quiz` and `submit_answer`, each with a description of one or two sentences.
2.2 THE SYSTEM SHALL give every tool a strict zod input schema (unknown keys rejected) from `core/mcp-tools.ts`: `get_project_context`, `get_due_reviews` and `start_quiz` take `{}`; `get_decisions` takes `{ count?: int 1..10 }`; `submit_answer` takes `{ quizId: /^mq_[0-9a-f]{16}$/, questionId: string 1..200 chars, choiceNumber?: int 1..10, choiceText?: string 1..500 chars, text?: string up to AI_LIMITS.maxAnswerChars }` (changed Dec 2 after manual test): `choiceNumber` is the 1-based number the user saw; the 0-based `choiceIndex` is gone, so a stale agent that still sends it gets `invalid-input` instead of a shifted answer. (changed Dec 2 after review) The SDK input schema of `submit_answer` is the strict schema made loose (`.loose()`), so a call with `choiceIndex` or any other unknown key reaches the handler, which parses with the strict schema and returns the fixed `invalid-input` text that names `choiceNumber`; the SDK would otherwise reject it with its own "unrecognized key" text. The other four tools stay strict in the SDK. Nothing is recorded for such a call.
2.3 IF `submit_answer` gets none or more than one of `choiceNumber`, `choiceText` and `text`, or the key `choiceIndex`, THEN THE SYSTEM SHALL return the `invalid-input` error (changed Dec 2 after manual test). Its fixed text SHALL name `choiceNumber` and `choiceText` and say `choiceIndex is no longer accepted`.
2.4 THE SYSTEM SHALL mark `get_project_context`, `get_due_reviews` and `get_decisions` with the annotation `readOnlyHint: true`.

## 3. Outputs
3.1 THE SYSTEM SHALL pass every string it puts in a tool result through `toPlainText` (with `keepNewlines` for PROJECT.md text, decision fields and prompts).
3.2 THE SYSTEM SHALL keep every tool result at or below 65,536 UTF-8 bytes. Lists are cut to the longest prefix that fits and flagged `truncated: true`; IF a result still does not fit, THEN THE SYSTEM SHALL return the `output-too-large` error.
3.3 THE SYSTEM SHALL return paths only as relative paths that pass `isSafeRelativePath`; others are left out.
3.4 IF a handler throws, THEN THE SYSTEM SHALL return the `internal` error and log only the error name to stderr.

## 4. `get_project_context`
4.1 THE SYSTEM SHALL return the text of `PROJECT.md` (read with a 1 MB cap, then cut to 32,768 bytes of JSON-escaped text at a character boundary, `truncated` set when cut), the last sync time, the pending quiz's file list (max 20 paths) and creation time, the `formatMapSummary` lines of the pending quiz's files, the number of valid cards, the number due today and the next review date.
4.2 IF `PROJECT.md` is missing or not a regular UTF-8 file, THEN THE SYSTEM SHALL return `project: null` and a note, not an error.
4.3 THE SYSTEM SHALL run no git command for this tool; without a pending quiz the summary is empty.
4.4 IF `.seance/state.json` is invalid, THEN THE SYSTEM SHALL still return the PROJECT.md text with `state: "invalid"` and no card or sync fields.

## 5. `get_due_reviews`
5.1 THE SYSTEM SHALL return up to 20 due cards from `dueCards(cards, today)` with key, concept, kind, path, prompt, choices (choice cards), added date, due date and review count, plus the invalid-card count, the next review date and the hint `Run seance review in a terminal to review these cards.`
5.2 THE SYSTEM SHALL never include a card's `answerIndex`, `rubric` or model answer.
5.3 THE SYSTEM SHALL never write `.seance/state.json` for this tool.
5.4 IF the state file is invalid, THEN THE SYSTEM SHALL return the `state-invalid` error.

## 6. `get_decisions`
6.1 THE SYSTEM SHALL read `DECISIONS.md` (cap `DECISION_LIMITS.maxFileBytes`) with `parseDecisionLog` and return the last `count` entries (default 3, max 10), newest first, each with date, task, title and the six fields (missing fields as `null`), plus `total`.
6.2 IF `DECISIONS.md` is missing or not a regular UTF-8 file under the cap, THEN THE SYSTEM SHALL return `entries: []` and a note, not an error.

## 7. `start_quiz`
7.1 THE SYSTEM SHALL pick files and questions as `seance quiz --offline` does: the pending quiz's files, else the first 50 JS/TS files from `git ls-files`; structural questions from the map (seed and attempt from `quizSeed` / `readProgress`); if none, the pending quiz's stored questions reordered for the attempt; at most 10 questions passing `QuizItemSchema` with unique ids.
7.2 WHEN questions exist, THE SYSTEM SHALL open a quiz session and return the quiz id, the question count, the map summary lines and the first public question.
7.3 IF there is nothing to quiz on (no pending quiz and git fails, or no readable JS/TS file and no stored questions), THEN THE SYSTEM SHALL return `quizId: null` and the same line the CLI prints, not an error.
7.4 IF the state file is invalid, THEN THE SYSTEM SHALL return the `state-invalid` error.

## 8. `submit_answer`
8.1 THE SYSTEM SHALL accept an answer only for the current question of a live quiz session; IF the quiz id is unknown or expired, THEN `unknown-quiz`; IF `questionId` is not the current question, THEN `wrong-question` naming the current question id (changed after review: the shown question id is opaque, `q1` to `qN` by position in the quiz, and never the internal id, which can hold the correct choice text; open question 19); IF the answer form does not fit the question kind, `choiceNumber` is above the number of choices, or `choiceText` is not exactly one shown choice, THEN `bad-answer` (changed Dec 2 after manual test). A rejected call SHALL not change the session.
8.2 WHEN a choice answer is accepted, THE SYSTEM SHALL record it with `answerChoice` and return `correct` and the correct choice text.
8.3 WHEN an explain answer is accepted, THE SYSTEM SHALL grade it by keywords only (the CLI's offline grading through `createBackend("offline", …).grade`), record it with `answerGraded(score, rough)` and return the score, the feedback and the rubric's key points and model answer.
8.4 THE SYSTEM SHALL never return the answer, rubric or model answer of a question before that question's answer is accepted (property M1).
8.5 WHEN an answer is accepted and the quiz is not complete, THE SYSTEM SHALL return the next public question.
8.6 WHEN the last answer is accepted, THE SYSTEM SHALL score with `finishSession` and the gate from `readGate`, save the result (section 10), remove the session and return the score, pass mark, gate line, missed concepts, cards added / not added, first review date and `saved: true|false` with a note.

8.7 (changed Dec 2 after manual test) THE SYSTEM SHALL return the choices of every public question as `[{ number: 1, text: "..." }, ...]`, numbered from 1 in the order shown, in `start_quiz`, in the `next` question of `submit_answer` and in `get_due_reviews`. The `how` line of `start_quiz` SHALL tell the agent to show these numbers and send `choiceNumber` as the user picked it (never minus 1) or `choiceText`.
8.8 (changed Dec 2 after manual test) WHEN `submit_answer` gets `choiceNumber` N for a choice question with K choices (1 <= N <= K), THE SYSTEM SHALL grade the Nth shown choice (index N - 1). WHEN it gets `choiceText`, THE SYSTEM SHALL grade the choice whose shown text equals it exactly; a text that matches no choice, or more than one, is `bad-answer`. A number below 1 is rejected by the input schema (`invalid-input`) and a number above K is `bad-answer`; neither is recorded.
8.9 (changed Dec 2 after manual test) WHEN the `text` of an explain answer is blank (empty, whitespace or only invisible characters: Unicode format and control characters, the Hangul fillers, the combining grapheme joiner and variation selectors; `isBlankAnswer`, changed Dec 2 after review), THE SYSTEM SHALL score it 0 with the feedback `No answer was given.` without calling the grader.

## 9. Session store
9.1 THE SYSTEM SHALL keep at most 4 quiz sessions; WHEN a fifth starts, THE SYSTEM SHALL drop the least recently used one.
9.2 THE SYSTEM SHALL drop a session idle for more than 60 minutes (measured with the injected clock on every tool call).
9.3 THE SYSTEM SHALL make quiz ids `mq_` + 16 lowercase hex characters from an injected random source (`crypto.randomBytes(8)` in production).

## 10. Saving the result
10.1 THE SYSTEM SHALL write `.seance/state.json` once per finished quiz: read the state again, apply `applyQuizResult` with the pending quiz id seen at start, `today` as the local date, `source: "offline"`, and write through `saveWithRetry` (one merge retry).
10.2 THE SYSTEM SHALL run saves one at a time inside the server (an in-process queue).
10.3 IF the state is invalid at finish, the write conflicts twice, or the write fails, THEN THE SYSTEM SHALL return the result with `saved: false` and a fixed note (`state-invalid`, `changed during the quiz`, or `could not write .seance/state.json: <code>`), not an error.
10.4 THE SYSTEM SHALL write nothing for a quiz that is not finished.

## 11. Registration in this repo
11.1 THE SYSTEM SHALL add `.kiro/settings/mcp.json` with server `seance`: `command: "node"`, `args: ["packages/cli/dist/index.js", "mcp"]`, `disabled: false`, `autoApprove` with all five tool names.

## 12. `seance-tutor` agent and `seance init` (changed Dec 1: Task 11)
12.1 THE SYSTEM SHALL change the generated `.kiro/agents/seance-tutor.json` to `tools: ["read", "@seance", "@power-seance-seance"]`, `includeMcpJson: true`, `includePowers: true`; other fields stay (seance-init 8.1).
12.2 THE SYSTEM SHALL have the prompt name all five tools and the flow: `start_quiz`, ask one public question at a time, show the choices with the numbers the tool gives them (from 1) and pass the user's pick to `submit_answer` as `choiceNumber` exactly as shown (never minus 1) or `choiceText`, and an explain answer as `text` (changed Dec 2 after manual test), never guess or reveal an answer before `submit_answer` returns it, report the score at the end, and send the user to `seance review` for due cards. The fallback text for missing tools stays (seance-init 8.2).
12.3 THE SYSTEM SHALL not write `.kiro/settings/mcp.json` in user projects; `init` SHALL print one tip line: `For the tutor's tools, install the Seance power or add "seance mcp" to .kiro/settings/mcp.json.`

## 13. Power package
13.1 THE SYSTEM SHALL create `packages/power/plugin.json` with `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name: "seance"`, `version: "0.1.0"`, `description`, `author: { name: "Vedant Hande" }`, `keywords` (including `quiz me`, `seance`, `spaced repetition`), `license: "MIT"`.
13.2 THE SYSTEM SHALL create `packages/power/mcp.json` with `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and server `seance`: `type: "stdio"`, `command: "npx"`, `args: ["-y", "seance-cli@0.1.0", "mcp"]` (placeholder name and version, set in Task 10), no `env`.
13.3 THE SYSTEM SHALL create `packages/power/skills/quiz-me/SKILL.md` with front matter `name: quiz-me` and a `description`, and steps: call `start_quiz`; show the summary; ask one question at a time with the choices numbered as the tool gives them (from 1; changed Dec 2 after manual test) or as free text; call `submit_answer`; say correct/incorrect and the right answer; at the end report score, gate line and cards; for due cards suggest `seance review`; never write code; never reveal an answer early.
13.4 THE SYSTEM SHALL create `packages/power/dev.kiro/INSTRUCTIONS.md` (at most 20 lines: what the power does, the tools, that it sends nothing over the network).
13.5 THE SYSTEM SHALL keep `packages/power/` free of a `package.json` (it is not an npm workspace).

## 14. Tests and layout
14.1 THE SYSTEM SHALL put the pure functions in `core/mcp-tools.ts`, `core/mcp-quiz.ts`, `core/mcp-views.ts` with property tests (design "Correctness properties") and re-export them from `packages/core/src/index.ts`.
14.2 THE SYSTEM SHALL move the file/question selection of `commands/quiz.ts` (`choosePaths`, `readMap`, `usable`) into `packages/cli/src/quiz-input.ts` without changing `seance quiz` behaviour; existing quiz tests SHALL pass unchanged.
14.3 THE SYSTEM SHALL test the handlers in-process with temp folders and injected clock, random source and git runner, and the server with the SDK's `InMemoryTransport`; one integration test SHALL spawn the built CLI (`node packages/cli/dist/index.js mcp --dir <tmp>`) with the SDK client over stdio, list the tools and run a full quiz.
14.4 THE SYSTEM SHALL make the root `test` and `test:cli` scripts build `@seance/cli` before vitest runs, so the integration test never skips.

## Open questions
1. **No network in the server (Dec 1, default taken, Vedant away).** `start_quiz` uses structural questions only (pending quiz from `seance sync`, else structural from the first 50 JS/TS files). The calling agent is already an AI, the server stays offline and free, and no code leaves the machine through it. `QuizRecord.source` is `"offline"`.
2. **Answers stay on the server (Dec 1, default taken, Vedant away).** `start_quiz` returns public questions; `submit_answer` checks one answer at a time, in order, and reveals that answer only after it is accepted. A choice answer is the number the user saw next to the choice, counted from 1, or the exact choice text (changed Dec 2 after manual test); it was a 0-based index.
3. **Session limits (Dec 1, default taken, Vedant away).** 4 sessions, 60 min idle expiry, least recently used dropped first; sessions are lost on restart and an unfinished quiz saves nothing.
4. **Review stays in the CLI (Dec 1, default taken, Vedant away).** `get_due_reviews` is read-only and points to `seance review`. Reason: a review mode in `submit_answer` would need a second session kind and a second write path (`applyReviewResult`) for a flow the CLI already covers; it can be added later without changing the tool inputs.
5. **Keyword grading only (Dec 1, default taken, Vedant away).** Explain questions are graded with the CLI's keyword grader (rough match). Structural quizzes have no explain question today; stored pending items may.
6. **One write at the end (Dec 1, default taken, Vedant away).** The state is read again at finish (a quiz can take minutes) and saved with `saveWithRetry`; the pending quiz id and attempt are the ones seen at `start_quiz`. A failed save still returns the score with `saved: false`.
7. **Output format (Dec 1, default taken, Vedant away).** One text item of compact JSON; caps 64 KB per result, 32 KB of PROJECT.md, 20 due cards, 3 (max 10) decisions, `maxToolInputElements` 64. Missing PROJECT.md or DECISIONS.md, nothing due and nothing to quiz on are normal results with a note.
8. **Input errors from the SDK (Dec 1, default taken, Vedant away).** The SDK validates arguments against our zod schema before the handler runs and returns its own `isError` text; that text only describes the caller's own input. Errors from our handlers use the fixed messages.
9. **Gate (Dec 1, default taken, Vedant away).** A strict gate blocks nothing in MCP; the result carries the same gate line as the CLI.
10. **`init` does not write `mcp.json` (Dec 1, default taken, Vedant away).** The power or the user registers the server; `init` prints one tip.
11. **Tutor tool selectors (Dec 1, default taken, Vedant away).** Kiro namespaces a power's servers (`seance` becomes `power-seance-seance`), so the tutor lists both `@seance` and `@power-seance-seance` and sets `includePowers: true`. Not documented: whether a selector for a server that is not configured is accepted silently. The manual check (tasks 14) confirms it; if Kiro rejects it, the fallback is `tools: ["read", "@mcp"]`.
12. **Pinned `npx` in the power (Dec 1, default taken, Vedant away).** `mcp.json` runs `npx -y seance-cli@0.1.0 mcp` instead of an unpinned name, following the pinning rule. Name and version are placeholders until Task 10's npm name check.
13. **`dev.kiro/INSTRUCTIONS.md` (Dec 1, default taken, Vedant away).** The power docs list it as optional; the steering's `packages/power` list (`plugin.json`, `skills/`, `mcp.json`) matches the docs otherwise, so the list is followed plus this one file.
14. **Auto-approve in this repo (Dec 1, default taken, Vedant away).** All five tools are auto-approved here: the server makes no network call and can only write `.seance/state.json`, and asking on every answer would break the quiz flow. The power's `mcp.json` sets no `autoApprove` (not in the documented power schema); users approve in Kiro.
15. **Working folder (Dec 1, default taken, Vedant away).** The Kiro MCP docs show no `cwd` field; the repo entry and the power rely on Kiro starting the server in the workspace root. The manual check confirms it with `get_project_context`.
16. **Template change on re-run (Dec 1, default taken, Vedant away).** The tutor template changes its hash: an unedited `seance-tutor.json` is `updated` on the next `init`, an edited one is `skipped (edited)` (existing seance-init rules).
17. **Stdio limits.** No locking between the server and a terminal `seance quiz` beyond the merge-once retry (same known limit as Task 7).

## Found during build (Task 11, Dec 1)
18. **(found during build) Log lines come from the handlers.** `createMcpHandlers` writes the one stderr line per call (tool, `ok` or error code, ms; for `internal` also the error name), because it owns the clock and `err`. `mcp-server.ts` writes nothing. Input rejected by the SDK before a handler runs (bad type, unknown key, over 64 elements) is not logged.
19. **(found during build; changed after review) Shown ids.** Structural question ids can hold the correct choice (`async-pick:${display}`) and a NUL separator (`import-from:src/a.ts\0./b`), so showing the internal id would leak the answer. The id shown to the caller (`PublicQuestion.id`, the one `submit_answer` must send back, and the one `wrong-question` names) is `q<position>` (`q1` to `qN`, position = `PublicQuestion.number`), and `submitAnswer` compares against `q<outcomes + 1>`. The internal id never appears in a tool result or error. `start_quiz` still drops a question whose internal id repeats an earlier one (`usable` does it; `startSession` rejects repeats). Reason: found in review; property M1 now checks values, not only key names.
20. **(found during build) `isSafeRelativePath` moved to core.** The MCP views need it, so it now lives in `core/mcp-tools.ts`; `cli/quiz-ui.ts` re-exports it unchanged for the quiz and review code.
21. **(found during build) Percentages.** The explain `Reveal.score`, `final.score` and `final.passMark` are whole percents (0-100), as the design says for `submit_answer`.
22. **(found during build) Check order in `submitAnswer`.** `invalid-input` (none or several of `choiceNumber`, `choiceText` and `text`; changed Dec 2), `unknown-quiz`, `wrong-question`, `bad-answer`. An explain answer without a `grade` from the caller is `bad-answer`.
23. **(found during build) One queue for quiz calls.** `start_quiz` and `submit_answer` run one after another (not only the saves), so two answers to the same quiz cannot interleave while the keyword grade is computed. The three read tools run freely.
24. **(found during build) Ending stdin.** The SDK's stdio transport does not watch for the end of stdin, so `runMcp` closes the server on `end` (requirement 1.7); `runMcp` takes optional `stdin` and `stdout` streams for tests.
25. **(found during build) Tip line only with the kiro target.** `init` prints the requirement 12.3 tip only when the `kiro` target is selected, since only that target writes the tutor agent.
26. **(found during build) `.kiro/settings/mcp.json` not created.** The builder's file-write tool denies writes under `.kiro/settings/`, so task 10's file is missing; `packages/cli/src/mcp-settings.test.ts` skips (named as skipped) until it exists. Its content is in requirement 11.1. (changed after review) Vedant creates `.kiro/settings/mcp.json` by hand from requirement 11.1 (`TEST_PLAN.md` lists the content); the builder does not work around the permission rule.
27. **(found during build) `fitList` with a too-large frame.** If even the empty list does not fit, `fitList` returns the empty-list JSON and `replyFromJson`/`toolText` answer `output-too-large`.
28. **(found during build) `get_project_context` reads files.** The structure summary of the pending quiz's files comes from `readMap` (up to 50 files of 100 KB, no git), so the call reads those files from disk.
29. **(found in review; changed after review) A failed finish can be retried.** submit_answer stores the new quiz state only after the finish step (scoring and save) returned. If the finish step throws, the call returns internal, the session stays at its last question and the same answer can be sent again. A failed state write is not a throw: it still returns the score with saved: false (open question 6).
30. **(found in review; changed after review) Decision text keeps its line breaks.** get_decisions passes the six decision fields through 	oPlainText with keepNewlines, as requirement 3.1 says.
31. **(changed Dec 2 after manual test) BLOCKER: answers shifted by one.** In Kiro the seance-tutor agent showed the choices numbered 1-4 and passed the user's number as the 0-based `choiceIndex`, so every answer was recorded as the choice below the intended one. Automated tests could not see it: they sent indexes straight to the tool. Fix: choices are returned as `{ number, text }` from 1, `submit_answer` takes `choiceNumber` (1-based) or `choiceText` and rejects `choiceIndex` (requirements 2.2, 2.3, 8.1, 8.7, 8.8, 12.2, 13.3). Tests: number 4 of 4 is graded as the 4th choice, `choiceText` works, out-of-range numbers are rejected, and the old 0-based call cannot score. Not covered: an agent that ignores the tool's numbers and shows its own; `choiceText` guards against that.
32. **(changed Dec 2 after manual test) Blank explain answer.** See 8.9. Structural quizzes have no explain question today, so this matters for stored AI questions only.
