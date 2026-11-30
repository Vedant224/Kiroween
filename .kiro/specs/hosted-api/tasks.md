# Tasks: hosted API on Netlify Functions (Task 8)

Run `npm run test:core` after every core step, `npm run test:ai` after the ai step, `npm run test:web` after every web step and `npm run test:cli` after every cli step; each must pass before the next one. No new npm package. Before step 1: check that D1-D3 in `requirements.md` are decided (if Vedant changed a default, update requirements and design first) and that Vedant has OK'd `@seance/core` and `@seance/ai` as workspace dependencies of `apps/web` (open question 10). Install only with `npx -y npm@11.21.3 install`. No test uses the network, `netlify-cli` or `process.env`. Budget: about 150 credits for the whole task; stop and report if it runs past that or past 2 hours.

- [x] 1. Workspace for the functions (after Vedant's OK)
  - `apps/web/package.json` (`@seance/web`, `private`, `"type": "module"`, dependencies `"@seance/core": "0.0.0"`, `"@seance/ai": "0.0.0"`, no scripts needed beyond `test`). `apps/web/tsconfig.json` (extends `../../tsconfig.base.json`, `noEmit`, includes `netlify/**/*.ts`) and `tsconfig.check.json` (same, tests included). `apps/web/netlify.toml`: `[functions] directory = "netlify/functions"` and `node_bundler = "esbuild"`, nothing else.
  - Root `package.json`: add `test:web` (`npm run build -w @seance/core && npm run build -w @seance/ai && vitest run apps/web`); append `&& tsc -p apps/web/tsconfig.check.json` to `typecheck`. `npm test` already finds `apps/**/*.test.ts`.
  - Run the install, check that only workspace links changed in the lockfile, `npm audit`.
  - _Requirements: 10.1, 10.2; open question 10_

- [x] 2. Capped map schema (`core/structure-map-schema.ts`)
  - `MAP_SCHEMA_LIMITS`, `StructureMapSchema` (design "Map schema") with a type test against `StructureMap`. Export `normalisePath` from `index.ts` too.
  - Tests: the fixture project map passes; a map with 51 files, 2 001 functions, a 501-char name, `schemaVersion: 2` each fail; property P1.
  - _Requirements: 4.2; open questions 4, 5_

- [x] 3. Request and response schemas (`core/api-schemas.ts`)
  - `API_LIMITS`, `SourceFilesSchema`, `StructureRequestSchema`, `QuizRequestSchema`, `GradeRequestSchema`, `SERVED_BY_QUIZ`, `SERVED_BY_GRADE`, the three response schemas and types (design "Request schemas").
  - Tests: the H5 and H9 bodies give the paths of the design; property P2.
  - _Requirements: 2.7, 5.1, 6.1_

- [x] 4. Errors (`core/api-errors.ts`)
  - `API_ERROR_CODES`, `ApiErrorSchema`, `apiError` (design "Errors" table).
  - Tests: E3, one example per code; property P5.
  - _Requirements: 2.1-2.8, 4.2_

- [x] 5. Rate limiter (`core/rate-limit.ts`)
  - `RateRule`, `RateDecision`, `RateLimiter`, `HOSTED_RATE_RULES`, `RATE_MAX_KEYS`, `createRateLimiter`, `rateKey` (design "Client key", "Rate limiter").
  - Tests: E1, E2; a bad rule throws `RangeError`; properties P3, P4.
  - _Requirements: 3.2, 3.3, 3.4_

- [x] 6. Client helpers (`core/api-client.ts`) and the `hosted` source
  - `parseApiUrl`, `fitQuizFiles`, `parseQuizResponse`, `parseGradeResponse` (design "CLI client"). Add `hosted` to `QuizSource`, `pickQuizSource` (`hostedUrl`) and `QuizProgressSchema`'s `lastResult.source`.
  - Tests: E5, E6, E7, C1; existing Task 7 core tests still pass; properties P7, P8, P9.
  - Export every new core name from `packages/core/src/index.ts` (one group, header comment mentions Task 8). Run `npm run typecheck`.
  - _Requirements: 9.1, 9.2, 9.5, 9.6, 9.9_

- [x] 7. Hosted chain config (`ai/hosted-config.ts`)
  - `HOSTED_TIMEOUTS`, `hostedChainConfig` (design "Hosted config"); export from `packages/ai/src/index.ts`.
  - Tests: E4; property P6.
  - _Requirements: 7.1, 7.2_

- [x] 8. HTTP helpers and handlers (`apps/web/netlify/lib/http.ts`, `handlers.ts`, `deps.ts`)
  - `NetlifyContext`, `FunctionConfig`, `readCappedBody`, `isJsonContentType`, `jsonResponse`, `errorResponse`; `HandlerDeps`, `handleStructure`, `handleQuiz`, `handleGrade` (design "Handler flow"); `realDeps(route)` with module-level limiters from `HOSTED_RATE_RULES`, `env: process.env` read per call, `log: console.log`, `now: Date.now`.
  - Tests (`handlers.test.ts`, `http.test.ts` in `netlify/lib/`): H1-H11. Fake provider replies come from a small local fake `ClientFactory` (same shape as `packages/ai/src/test-support/fake-client.ts`; copy, do not import across packages' test folders).
  - _Requirements: 2, 3.2, 3.3, 4, 5, 6, 7, 8_

- [x] 9. Function entry files (`apps/web/netlify/functions/structure.ts`, `quiz.ts`, `grade.ts`)
  - Default export calling the handler with `realDeps(route)`; literal `export const config = { ... } satisfies FunctionConfig` with the paths and the D2 `rateLimit` values of the design. Nothing else in this folder.
  - Tests: H12 (imports `config` from the three files).
  - _Requirements: 1.1-1.3, 3.1_

- [x] 10. CLI hosted backend (`packages/cli/src/hosted-api.ts`, `quiz-backend.ts`, `commands/quiz.ts`, `commands/review.ts`)
  - `DEFAULT_API_URL` (`undefined`), `HOSTED_CLIENT_TIMEOUT_MS`, `HostedReply`, `HostedApi`, `createHostedApi`; `destination` on every backend; `createBackend("hosted", { hosted, warn })`. In `quiz.ts` / `review.ts`: read `parseApiUrl(env.SEANCE_API_URL ?? DEFAULT_API_URL)`, pass it to `pickQuizSource`, ask the D1 consent prompt, print `backend.destination` in the notice lines.
  - Tests: C2, C3, C4; all Task 7 cli tests still pass unchanged.
  - _Requirements: 9.1-9.9; open question 18_

- [ ] 11. Manual check (Vedant runs it; not in `package.json`)
  - Build core and ai (`npm run build -w @seance/core && npm run build -w @seance/ai`), then run `npx -y netlify-cli@27.20.1 dev` in `apps/web` (`netlify-cli` is not in any `package.json`), with a local `apps/web/.env` holding real keys (never committed). Check: `POST /api/structure` and `/api/quiz` with a small file give 200; `/api/quiz` with no keys gives `servedBy: "structural"`; a 150 KB body gives 413; `GET` gives 405; `SEANCE_API_URL=http://localhost:8888 seance quiz` in a test repo asks the D1 question and shows AI questions. If `netlify dev` needs a publish folder, note it in open questions instead of adding web files (Task 9 owns them). Platform rate limits are checked after deploy in Task 10 (deploy log lists the rules).
  - _Requirements: 1.1, 2.4, 5.3, 9.3_

- [x] 12. Docs and commit
  - Update `PROJECT.md` (Task 8 status, a "Key decisions" entry: files-only API, D1-D3 as decided, `SEANCE_API_URL`, hosted limits) and `docs/KIRO_USAGE.md` (which Kiro feature helped). Add anything found during the build to `requirements.md` open questions as "(found during build)".
  - Once `npm test` and `npm run typecheck` pass: stage files by name (never `.env`), commit `Task 8: hosted API on Netlify Functions`, `git push origin main`.
