# Tasks: AI provider chain (Task 4)

Run `npm run test:core` after every core step and `npm run test:ai` after every ai step; both must pass before the next one. No new dependencies (`openai` 7.62.0, `zod` 4.6.7 are installed). No real network in any test: the client is a fake or uses an injected `fetch`.

- [x] 1. Optional quiz fields
  - In `scoring.ts` add `SourceRef`, `Rubric` and the optional `prompt`, `source`, `rubric` fields (design). Export the new types from `index.ts`.
  - Tests: all existing Task 2/3 tests pass unchanged; a type test that `StructuralQuestion[]` and an explain item with a rubric are assignable to `QuizQuestion[]`.
  - _Requirements: 7.1_

- [x] 2. Schemas and limits
  - Create `ai-schemas.ts`: `EXTRA_CONCEPTS`, `QUIZ_CONCEPTS`, `QuizConcept`, `QuizItem`, `AI_LIMITS`, `AiEnvelopeSchema`, `AiQuestionSchema`, `AiGradeSchema`, `QuizItemSchema`.
  - Tests: one valid and one invalid example per schema; a type test that `QUIZ_CONCEPTS` contains every `StructuralConcept`.
  - _Requirements: 3.2, 5.5, 2.5_

- [x] 3. Quiz checks
  - Create `ai-check.ts` with `extractJson`, `mapNames`, `checkAiQuiz`, `fillQuiz`.
  - Tests: E7, the fence part of E9; properties P7, P11 and the `checkAiQuiz` part of P8.
  - _Requirements: 3.1-3.7_

- [x] 4. Prompts and excerpts
  - Create `ai-prompts.ts` with `summarizeMap`, `selectExcerpts`, `buildQuizMessages`, `buildGradeMessages`.
  - Tests: `toMatchSnapshot` of the fixture quiz messages; tag text removed from a grade answer; P8, P9 (with `arbProject`).
  - _Requirements: 5.4, 6.1-6.4_

- [x] 5. Grade checks
  - Add `keyTerms`, `keywordGrade`, `checkGrade` to `ai-check.ts`. Re-export all public core names from `index.ts` (named only; `fnv1a32` stays internal). Run `npm run typecheck` and `npm run build -w @seance/core`.
  - Tests: P10; `checkGrade` drops out-of-range and duplicate indexes and applies the evidence rule.
  - _Requirements: 5.5-5.7_

- [x] 6. Config and openai adapter
  - Root `package.json`: add `"test:ai": "npm run build -w @seance/core && vitest run packages/ai"`; extend `typecheck` with a new `packages/ai/tsconfig.check.json`.
  - Create `providers.ts`: `readChainConfig`, `ProviderCallError`, `createOpenAiClientFactory`. Check the `OpenAI` constructor options and error classes against the installed 7.62.0 typings.
  - Tests: the config part of E9, E10.
  - _Requirements: 1.1-1.5, 2.9_

- [x] 7. Chain
  - Create `chain.ts` with `runChain` (design algorithm) and `test-support/fake-client.ts` with `arbScript`.
  - Tests: E2, E5, E6; properties P3, P4, P5 on `runChain`.
  - _Requirements: 2.1-2.8_

- [x] 8. `generateQuiz` and `gradeExplanation`
  - Create `quiz.ts` and `grade.ts`; export them and the public types from `packages/ai/src/index.ts`.
  - Tests: E1, E3, E4, E8; properties P1, P2, P6; P5 again on both functions.
  - _Requirements: 4.1-4.4, 5.1-5.7_

- [x] 9. Demo script
  - Add `scripts/demo-quiz.mjs`: imports both `dist` builds, reads `packages/core/fixtures/project/src/*.ts`, builds the map, calls `generateQuiz` with `readChainConfig(process.env)` (the only `process.env` read), prints `servedBy`, `unconfigured`, one line per attempt and the questions with the correct choice marked; if there is an explain question, grades a sample answer and prints score, `servedBy` and `rough`. Never prints keys or prompts.
  - Root script: `"demo:quiz": "npm run build -w @seance/core && npm run build -w @seance/ai && node --env-file-if-exists=.env scripts/demo-quiz.mjs"`. Run it once without `.env` (must print `structural`).
  - _Requirements: 4.2, 1.1_

- [x] 10. Docs (no commit; the orchestrator commits after review)
  - Update `PROJECT.md` (Task 4 -> done with date, Task 5 -> next; Key decisions: grading fallback and partial-quiz rule as decided) and add a `### Task 4` entry to the `docs/KIRO_USAGE.md` task log (spec, PBT findings, spec gaps found).
  - _Requirements: all_

- [x] 11. Review fixes (changed after review; spec first, then code and tests, no commit)
  - Core: linear `extractJson`; evidence rule = model lists it AND `keywordGrade` test; reject explain key points without key terms; `source.path` must be a parsed file path; whole-identifier `refs` and backticked-name grounding; `modelAnswer` trimmed and capped; `covered` deduped (max 20); excerpts deduped by normalised path; `stripAnswerTags` as `do ... while`.
  - AI: `adminAPIKey: null`; base URLs with credentials rejected; `runChain` guards bad timeouts; `generateQuiz` tops up again after the schema filter.
  - Tests: worst-case timing of `extractJson`; bypass answer with an obeying model; the new semantic drops; real client with a hanging fetch in `runChain`; tie at the budget; varied quiz contents in the quiz properties.
  - _Requirements: 1.3, 1.5, 2.10, 3.1, 3.3, 3.4, 4.3, 5.5, 5.6, 5.8, 5.9, 6.1, 6.3_