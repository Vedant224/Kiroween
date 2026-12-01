# Tasks: `seance mcp` and the Seance power (Task 11)

Run `npm run test:core` after core steps and `npm run test:cli` after CLI steps. No new dependency (`@modelcontextprotocol/sdk` 1.32.2 is already pinned in `packages/cli`).

- [x] 1. Core `mcp-tools.ts`: `MCP_LIMITS`, `MCP_TOOL_NAMES`, the five strict input schemas, `MCP_ERRORS`, `fitList`, `capJsonText`, `toolText`.
  - Tests: M5, M6, M7, M10 (fast-check); examples: `{ count: 0 }`, `{ count: 11 }`, an extra key, a 201-char `questionId`, a bad `quizId` all fail; `{}` passes for the three no-input tools.
  - _Requirements: 2.2, 2.3, 3.2, 4.1_
- [x] 2. Core `mcp-quiz.ts`: `publicQuestion`, `openQuiz`, `submitAnswer`, `pruneStore` (pure; clock in ms and ids passed in; built on `startSession`, `answerChoice`, `answerGraded`).
  - Tests: M1, M2, M3, M4; examples from design "Example tests" (core).
  - _Requirements: 7.2, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1, 9.2_
- [x] 3. Core `mcp-views.ts`: `projectContextView`, `dueReviewsView` (on `dueCards`), `decisionsView` (on `parseDecisionLog` output).
  - Tests: M8, M9; examples: invalid state -> `state: "invalid"` without card fields; 25 pending files -> 20 and `filesTruncated`; decisions missing fields -> `null`.
  - _Requirements: 3.1, 3.3, 4.1, 4.2, 4.4, 5.1, 5.2, 6.1, 6.2_
- [x] 4. Re-export the new names from `packages/core/src/index.ts` (named only); `npm run typecheck`.
  - _Requirements: 14.1_
- [x] 5. CLI `quiz-input.ts`: move `choosePaths`, `readMap`, `usable` out of `commands/quiz.ts` unchanged (`choosePaths` returns `undefined` instead of throwing `Stop`, quiz.ts keeps printing its line). Existing quiz tests pass unchanged.
  - _Requirements: 14.2_
- [x] 6. CLI `mcp-handlers.ts`: `createMcpHandlers(root, deps)` with the in-memory store, keyword grading via `createBackend("offline", …)`, the save queue and `saveWithRetry`.
  - Tests (temp folders, injected clock, `randomId`, git runner, `fs`): every handler example in design "Example tests" (cli handlers), including one write per finished quiz, merge-once on a changed state, `saved: false` on a failed write, no `fetch`, no stdout write.
  - _Requirements: 1.3, 1.5, 3.4, 4.x, 5.x, 6.x, 7.x, 8.x, 10.x_
- [x] 7. CLI `mcp-server.ts` and `commands/mcp.ts`; wire `mcp` in `src/index.ts` (update its header comment). `McpServer({ name: "seance", version }, { maxToolInputElements: 64 })`, `readOnlyHint` on the three read tools, one stderr line per call.
  - Tests: `InMemoryTransport` examples (tool list, annotations, over-cap and over-64-elements inputs rejected, error replies have `isError: true` and a fixed text); `--dir` not a folder exits 1 with the stderr line.
  - _Requirements: 1.1, 1.2, 1.4, 1.6, 1.7, 2.1, 2.4_
- [x] 8. Root scripts: `test` and `test:cli` build `@seance/cli` after `@seance/ai`. Integration test `packages/cli/src/mcp-stdio.test.ts`: spawn `node packages/cli/dist/index.js mcp --dir <tmp git repo>` with `StdioClientTransport`, list tools, run a full quiz, check `.seance/state.json`.
  - _Requirements: 14.3, 14.4_
- [x] 9. `seance init` tutor template (core `init-templates.ts`): selectors, `includePowers`, prompt of requirement 12.2, and the `init` tip line. Update init snapshot/template tests; a test checks every tool name in the prompt is in `MCP_TOOL_NAMES`. seance-init requirements 8.1, 8.2 and open question 66 are already marked "(changed Dec 1: Task 11)".
  - _Requirements: 12.1, 12.2, 12.3_
- [ ] 10. (part done, changed after review: the test exists and skips; Vedant creates the file by hand, open question 26) This repo's `.kiro/settings/mcp.json` (requirement 11.1); a test parses it and checks command, args and the five `autoApprove` names.
  - _Requirements: 11.1_
- [x] 11. `packages/power/`: `plugin.json`, `mcp.json`, `skills/quiz-me/SKILL.md`, `dev.kiro/INSTRUCTIONS.md`; test `packages/cli/src/power-files.test.ts` (fields, schema URLs, pinned `npx` spec, front matter, tool names, no `package.json`).
  - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5_
- [ ] 12. Docs: PROJECT.md (Task 11 row, features row `seance mcp`, folder lines for `packages/power/` and `.kiro/settings/`, a key-decisions bullet), `docs/KIRO_USAGE.md`, a `DECISIONS.md` entry.
- [ ] 13. `npm test`, `npm run typecheck`, `npm audit` (expect no new advisories; no package added). Commit `Task 11: MCP server and Seance power` and push, per structure steering.
- [ ] 14. Manual check (Vedant, not the builder):
  - 14.1 Kiro IDE in this repo: `npm run build -w @seance/core && npm run build -w @seance/ai && npm run build -w @seance/cli`; the MCP panel shows `seance` connected with 5 tools; `get_project_context` returns this repo's PROJECT.md (confirms the server's working folder, open question 15); a chat "quiz me" runs `start_quiz` and `submit_answer` to the end, and `.seance/state.json` gets the missed cards.
  - 14.2 Kiro CLI: `kiro-cli` in this repo, `/mcp` lists `seance`; run one quiz with the `seance-tutor` agent from a scratch `seance init` folder (with `seance mcp` added to its mcp.json by hand).
  - 14.3 Power: Powers panel, Add Custom Power, Import power from a folder, `packages/power`; check it imports, the `quiz-me` skill is listed and the server name is `power-seance-seance` (the `npx` start itself only works after Task 10 publishes the CLI). Check the tutor agent loads with the `@power-seance-seance` selector when the power is not installed (open question 11); if not, switch to `@mcp` and note it.
