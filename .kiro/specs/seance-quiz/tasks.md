# Tasks: `seance quiz` and `seance review` (Task 7)

Run `npm run test:core` after every core step and `npm run test:cli` after every cli step; both must pass before the next one. No new npm dependency. Before step 1: check that D1-D3 in `requirements.md` are decided (if Vedant changed a default, update requirements and design first) and that Vedant has OK'd `@seance/ai` as a workspace dependency of `packages/cli` (open question 24). Install only with `npx -y npm@11.21.3 install` if needed. Core tests need no disk and no clock; cli tests use `fs.mkdtemp` folders, a scripted `Prompter` and a fake `ClientFactory`, never the network. Budget: about 150 credits for the whole task; stop and report if it runs past that or past 2 hours.

- [x] 1. Wiring for `@seance/ai` in the cli (after Vedant's OK)
  - Add `"@seance/ai": "0.0.0"` to `packages/cli/package.json` `dependencies`; add `npm run build -w @seance/ai` after the core build in the root `test:cli` and `typecheck` scripts (and the cli `tsconfig` reference if the ai package needs one). Run the install, commit the lockfile change, `npm audit`.
  - _Requirements: 3.3, 10.2; open question 24_

- [x] 2. Plain text (`core/terminal-text.ts`)
  - `toPlainText` (design "Plain text"). Tests: E1; property P1.
  - _Requirements: 4.2_

- [x] 3. Map summary (`core/map-summary.ts`)
  - `MAX_SUMMARY_FILES`, `formatMapSummary`. Tests: E2; an unparsed file line; 12 files give 10 file lines and `and 2 more files`; property P9 (summary part).
  - _Requirements: 2.4_

- [x] 4. Quiz session (`core/quiz-session.ts`)
  - `QuizSource`, `pickQuizSource`, `AnswerOutcome`, `QuizSession`, `startSession`, `currentQuestion`, `answerChoice`, `answerGraded`, `isComplete`, `QuizSummary`, `finishSession`, `qualityFor`, `reorderChoices`, `formatQuizResult` (design "Session and checks", "Output").
  - Tests: E3, E4, E9, E10, E11 (source part); properties P2, P3, P4.
  - _Requirements: 3.1, 3.4, 3.5, 5.1, 5.3, 5.4, 6.3_

- [x] 5. Cards and state updates (`core/quiz-cards.ts`)
  - `MAX_REVIEW_PER_SESSION`, `MAX_QUIZ_FILES`, `ReviewCard`, `ReviewCardSchema`, `QuizProgress`, `QuizProgressSchema`, `readProgress`, `cardKey`, `quizSeed`, `pickQuizFiles`, `QuizRecord`, `QuizApply`, `applyQuizResult`, `DueCard`, `dueCards`, `nextDueDate`, `ReviewOutcome`, `applyReviewResult` (design "Cards"). Do not change `seance-state.ts` or `sm2.ts`.
  - Tests: E5, E6, E7, E8, E11 (files part), E12; a state with 200 cards adds none (`notAdded`); a state near 256 KB adds none; properties P5, P6, P7, P8, P9 (`pickQuizFiles` part).
  - _Requirements: 2.2, 6.1, 6.2, 6.4, 6.5, 6.6, 7.1, 7.3, 8.2, 8.3_

- [x] 6. Core exports
  - Export every new name from `packages/core/src/index.ts` (grouped, header comment mentions Task 7). Run `npm run typecheck`.
  - _Requirements: 10.1_

- [x] 7. Backend seam (`cli/src/quiz-backend.ts`)
  - `QuizBackend`, `createBackend` for `offline`, `structural` and `local-ai` (design "Types"). The offline/structural backend makes no network call (it never calls `generateQuiz` or `gradeExplanation`) and grades with `keywordGrade`. `label` lists configured provider names only, never keys or URLs.
  - Tests (`quiz-backend.test.ts`): offline `makeQuiz` on the fixture gives structural items and calls no factory; local-ai with a fake factory returns its questions and `servedBy`; `grade` falls back to keywords when the fake fails.
  - _Requirements: 3.2, 3.3, 3.6, 4.4_

- [x] 8. State and config I/O (`cli/src/quiz-io.ts`)
  - `readState` (256 KB, `readExisting`, `JSON.parse` in try/catch, `SeanceStateSchema`), `readGate` (64 KB, `SeanceConfigSchema`, missing -> soft 0.7, invalid -> warning with `firstIssuePath`), `saveWithRetry` (schema check, `writeAtomic`, one re-read and re-apply on `changed`).
  - Tests: invalid JSON / schema / Latin-1 / a folder at the path -> `{ ok: false }`; retry merges once; second change -> `conflict`; failed rename throws and leaves no temp file.
  - _Requirements: 5.2, 8.1, 8.3, 8.4, 8.5_

- [x] 9. `runQuiz` (`cli/src/commands/quiz.ts`)
  - Design "CLI flow" steps 1-10 with the Output table. Every printed model/state/map text through `toPlainText`; the 3.3 notice before `backend.makeQuiz` for `local-ai`; `PromptCancelled` -> 130 with nothing written.
  - _Requirements: 1.1-1.4, 2.1-2.5, 3.1-3.5, 4.1-4.4, 5.1-5.4, 6.6, 8.6, 9.1, 9.2_

- [x] 10. `runReview` (`cli/src/commands/review.ts`)
  - Design `runReview` paragraph: nothing due works without a TTY; the 7.4 notice once before the first AI grading call; `reorderChoices(question, reviews + 1)`; one write through `saveWithRetry`.
  - _Requirements: 1.1-1.3, 7.1-7.5, 8.1-8.6, 9.1, 9.2_

- [x] 11. Wire the commands (`cli/src/index.ts`) and integration tests
  - Register `quiz` and `review` with `--dir` and `--offline` (design "CLI flow" last paragraph); update the header comment. Check `node packages/cli/dist/index.js quiz --help` after a build.
  - `commands/quiz.test.ts`: Q1-Q10. `commands/review.test.ts`: R1-R5. Clean up temp folders in `afterEach`.
  - _Requirements: 1.1, 10.2, and the requirements of each test in design "Integration tests"_

- [ ] 12. Manual check, docs and commit
  - Manual (Vedant, real terminal): in a project where `seance sync` saved a pending quiz, run `seance quiz --offline` (map summary first, 5 questions, cards saved), then `seance quiz` with real keys (notice line, AI questions, explain graded), Ctrl+C once mid-quiz (nothing saved), and `seance review` after moving a card's `dueAt` to today. Record the result here.
  - Automated smoke run (done by the builder, not the manual check): in a scratch git repo (init --yes, sync) the built CLI printed `quiz --help` and `review --help`; `quiz --offline` without a terminal exited 1 with `seance quiz needs a terminal (it asks questions)`; `review` with no cards exited 0 (`no review cards yet; run seance quiz`); `quiz --dir <missing>` exited 1. The interactive checks above are still open (Vedant).
  - Update `PROJECT.md` (Task 7 status, feature rows, key decisions: D1-D3 as decided, card key rule, Ctrl+C rule, no `.env` loading) and `docs/KIRO_USAGE.md`. Commit as `Task 7: seance quiz and seance review` after `npm test` and `npm run typecheck` pass, then `git push origin main`.
  - _Requirements: all_

- [x] 13. Review fixes (after the Task 7 review; no second round)
  - [x] 13.1 Spec first: seance-sync 3.3, open question 25 and design (`.kiro/seance/` and `node_modules/` reserved); seance-quiz 2.2, 4.2, 8.5, open question 29(f) and the design notes, all marked "(changed after review)".
  - [x] 13.2 Quiz notice: `runQuiz` passes the answer-grading notice as `beforeGrade` (printed once before the first network grade, not when the 3.3 line was printed). Test Q11. Mutation-checked.
  - [x] 13.3 Core `isReservedPath` also reserves `.kiro/seance/` and `node_modules/` segments. Examples in `sync-changes.test.ts` and the `pickQuizFiles` test. Mutation-checked.
  - [x] 13.4 Q12: the "does not read paths that leave the project" test now has a real secret in the parent folder and can fail. Mutation-checked.
  - [x] 13.5 P6 draws questions from the stored questions of the state's cards, so the existing-card branches run in the property.
  - [x] 13.6 Nits: `await program.parseAsync(...)` on its own line, final newline in `core/src/index.ts`, dead `Stop` class removed from `review.ts`, `writeChecked` refuses a state over `STATE_LIMITS.maxBytes` (`STATE_TOO_LARGE`, Q13), `toPlainText` strips U+200E, U+200F, U+061C, comment about `saveWithRetry` calling the callback twice.
  - [x] 13.7 `npm test` and `npm run typecheck` pass.

## Task 13: decision log (added Dec 1: decision log)

The one task list for the whole feature. Requirements: seance-init 11.1-11.10 (`init:`), seance-sync 9.1-9.7 (`sync:`), seance-quiz 11.1-11.7 (`quiz:`), ai-chain 3.8, 3.9, 4.5, 6.5, 6.6 (`ai:`), hosted-api 5.5, 9.10 (`api:`). Designs: "Decision log" (seance-init), "Decision log check" (seance-sync), "Decision question" (ai-chain, seance-quiz), "Decision field" (hosted-api). Defaults taken while Vedant was away are the open questions marked "(Dec 1, default taken, Vedant away)". No new npm dependency. Run `npm run test:core` after core steps, `npm run test:ai` after ai steps, `npm run test:web` after web steps, `npm run test:cli` after cli steps; each must pass before the next step. Budget: stop and report past about 150 credits or 2 hours.

- [x] 13.1 Concepts (`core/ai-schemas.ts`, `core/ai-prompts.ts`)
  - Add `CODE_CONCEPTS`, `DECISION_CONCEPT`; `QUIZ_CONCEPTS = [...CODE_CONCEPTS, "decision"]`; the quiz system prompt lists `CODE_CONCEPTS`. Add `decision` to any exhaustive concept map in cli or web that `npm run typecheck` reports.
  - Tests: the existing quiz-messages snapshot is unchanged; `QuizItemSchema` accepts concept `decision`; the `STRUCTURAL_CONCEPTS` type test still passes.
  - _Requirements: ai: 6.5, 6.6_

- [x] 13.2 Decision log parser (`core/decision-log.ts`)
  - `DECISIONS_PATH`, `DECISION_LIMITS`, `DECISION_FIELDS`, `DECISION_LABELS`, `DecisionEntry`, `DecisionLog`, `parseDecisionLog`, `latestDecision`, `hasChoice`, `renderDecisionEntry`, `decisionPromptText`, `decisionKey`, `DecisionLogStateSchema`, `decisionLogState`, `compareDecisionLog` (seance-init design "Decision log").
  - Tests (`decision-log.test.ts`): E-DL1-E-DL4; properties DL1-DL6.
  - _Requirements: init: 11.4-11.9; sync: 9.2, 9.3_

- [x] 13.3 Sync helper (`core/decision-log.ts`)
  - `decisionCheck(read, stored)` (seance-sync design table).
  - Tests: the five table rows as examples; property DS1.
  - _Requirements: sync: 9.1-9.5_

- [x] 13.4 Init template and plan (`core/init-templates.ts`, `core/write-plan.ts`)
  - `DECISIONS_TEMPLATE`; the steering bullet in `seance-project.md` (and so the AGENTS.md block); `DECISIONS.md` as a `create-only` unit without `autoBody`, always rendered; `planInit` create-only branch for it; summary tip text.
  - Tests: DL4 template example; property DL7; P3 line limits still pass; update `renderInitFiles` examples/snapshots that list the files.
  - _Requirements: init: 11.1-11.3_

- [x] 13.5 Core exports
  - Export every new name from `packages/core/src/index.ts` (group with a Task 13 header comment). Run `npm run typecheck`.
  - _Requirements: init: 11.10_

- [x] 13.6 AI checks and prompt (`core/ai-check.ts`, `core/ai-prompts.ts`)
  - `checkAiQuiz` `decision` option with `isGroundedDecision` and `supported`; `buildQuizMessages(map, files, decision?)` with `DECISION_PROMPT_RULES` and the fenced `## Latest decision (DECISIONS.md)` part (ai-chain design "Decision question").
  - Tests: E-DQ1; properties DQ1, DQ2, DQ3.
  - _Requirements: ai: 3.8, 3.9, 6.5_

- [x] 13.7 `generateQuiz` (`packages/ai/src/quiz.ts`)
  - `QuizInput.decision`, passed on only when `hasChoice`.
  - Tests: property DQ4; a fake client receiving the decision part; an entry without Why sends none.
  - _Requirements: ai: 4.5_

- [x] 13.8 Request schema and client helpers (`core/api-schemas.ts`, `core/api-client.ts`)
  - `QuizRequestSchema.decision` (1-4 096 chars); `fitQuizFiles` option `decision` counted in the body size.
  - Tests: schema accepts 4 096 and rejects 4 097 chars and an empty string; `fitQuizFiles` with a 4 KB decision keeps fewer files.
  - _Requirements: api: 5.5, 9.10_

- [x] 13.9 Hosted handler (`apps/web/netlify/lib/handlers.ts`) and web check
  - `handleQuiz` parses `decision` and passes the entry to `generateQuiz` when `hasChoice`.
  - Tests: H13-H16; the request built by `apps/web/src/lib/api.ts` has no `decision` key. Run `npm run test:web`.
  - _Requirements: api: 5.5, 9.10_

- [x] 13.10 `seance init` writes DECISIONS.md (`cli/src/commands/init.ts`, `init-fs.ts` only if needed)
  - Tests (`init.test.ts`): a fresh `init --yes` creates `DECISIONS.md` equal to `DECISIONS_TEMPLATE` and the steering/AGENTS.md bullet; a second run reports it `unchanged`; a user-edited `DECISIONS.md` stays byte-identical; a Latin-1 one is `skipped (not Seance's)`; `--targets agents-md` still creates it; `--dry-run` lists it and writes nothing.
  - _Requirements: init: 11.1-11.3_

- [x] 13.11 `seance sync` check (`cli/src/commands/sync.ts`)
  - Read `DECISIONS.md`, `decisionCheck`, `decisionLog` in the state, the line last (seance-sync design "Decision log check").
  - Tests (`sync.test.ts`, real git): I13, I14, I15; the existing I1-I12 still pass unchanged.
  - _Requirements: sync: 9.1-9.7_

- [x] 13.12 `seance quiz` decision question (`cli/src/quiz-io.ts`, `cli/src/quiz-backend.ts`, `cli/src/commands/quiz.ts`)
  - `readDecision`; `QuizInput.decision` in the local-ai and hosted backends; notice and hosted consent text; hosted body and `parseQuizResponse` with `DECISIONS.md` allowed.
  - Tests: Q14-Q18 (seance-quiz design "Decision question"); `quiz-backend.test.ts`: structural backend ignores `decision`.
  - _Requirements: quiz: 11.1-11.7; api: 9.10_

- [x] 13.13 Seance's own DECISIONS.md
  - Create `DECISIONS.md` at the repo root from `DECISIONS_TEMPLATE` and backfill one entry per Task 1-9 (in order, dates from the `PROJECT.md` task table), taken from `docs/KIRO_USAGE.md` and the `PROJECT.md` key decisions; write `none` where the source says nothing; invent nothing.
  - Add to the "After each task" line of `.kiro/steering/structure.md`: also add an entry to `DECISIONS.md`.
  - Test (`packages/cli/src/repo-decisions.test.ts`): the repo's `DECISIONS.md` parses with `total >= 9`, tasks `1`-`9` in order, every entry has all six fields and `hasChoice`.
  - _Requirements: init: 11.4 (format); brief "Decision log"_

- [ ] 13.14 Docs, checks and commit
  - [ ] Update `PROJECT.md` (Task 13 row and status, feature rows for init/sync/quiz, key decision: decision log format, latest by position, `decisionLog` state key, AI-only decision question), `docs/KIRO_USAGE.md`, and add the Task 13 entry to `DECISIONS.md`.
  - [x] `npm test` and `npm run typecheck` pass (Dec 1, after review fixes: 72 files, 1,412 tests).
  - [ ] Stage files by name, commit as `Task 13: decision log`, `git push origin main`.
  - _Requirements: all of Task 13_
