# Tasks: web app (Task 9)

Run `npm run test:core` after every core step and `npm run test:web` after every web step; each must pass before the next one. Before step 1: check that D1-D3 in `requirements.md` still hold (if Vedant changed a default, update requirements and design first). Only the dependencies in design "Dependencies"; install only with `npx -y npm@11.21.3 install`. No test uses the network, a browser, jsdom or `process.env`. Never write model, map, user or stored text through anything but React text children and `displayText`. Budget: about 150 credits for the whole task; stop and report if it runs past that or past 2 hours.

- [x] 1. Dependencies
  - Add the approved packages at exact versions to `apps/web/package.json` (design "Dependencies"); install; list the new lockfile packages and their publish dates; pin any transitive package younger than 7 days with root `overrides` and re-install; `npm audit` (0 high). Record versions, overrides and the audit result in `requirements.md` open questions as "(found during build)".
  - _Requirements: 1.1; design "Dependencies"_

- [x] 2. Keep Babel out of the browser (`packages/core`)
  - `map-basics.ts` with `normalisePath`, `MAP_LIMITS`, `MAX_MENTIONED_NAMES`, `UNKNOWN_SUPERCLASS` moved verbatim; re-export from `structure-map.ts`; switch the imports in `structural-questions.ts`, `api-schemas.ts`, `api-client.ts`, `ai-prompts.ts`. `"sideEffects": false` in `packages/core/package.json`. Export `fnv1a32` from `index.ts`.
  - Test `browser-safe.test.ts` (design "Core changes" item 4). All existing core, ai and cli tests pass unchanged (`npm test`).
  - _Requirements: 12.4; D2_

- [x] 3. Quiz assembly (`packages/core/src/quiz-assembly.ts`)
  - `QUIZ_SIZE`, `AssembledQuiz`, `assembleQuiz` (design "Quiz assembly"); export from `index.ts` with a Task 9 header comment. The CLI is not changed.
  - Tests: X10; property W1.
  - _Requirements: 3.5, 3.6; open question 12_

- [x] 4. Scaffold, build and checks (`apps/web/`)
  - `index.html` (lang `en`, title `Seance`), `vite.config.ts` (react + tailwind plugins, `server: { port: 5173, strictPort: true }`, no `host`), `tsconfig.app.json`, `tsconfig.check.json` (+ `vite.config.ts`, `test/**/*.ts`), `src/main.tsx`, `src/App.tsx` (placeholder screen), `src/index.css` (design "Display text, theme, source guard"), `src/lib/utils.ts` (`cn`), `src/lib/theme.ts`, UI kit in `src/components/ui/`.
  - `apps/web/package.json` scripts: `build:deps` (`tsc -p ../../packages/core/tsconfig.json && tsc -p ../../packages/ai/tsconfig.json`), `dev` (`npm run build:deps && vite --port 5173 --strictPort`), `build` (`npm run build:deps && tsc -p tsconfig.app.json && vite build && node scripts/check-bundle.mjs`), `test`. Root: `build:web` (`npm run build -w @seance/web`); append `&& tsc -p apps/web/tsconfig.app.json` to `typecheck`. `netlify.toml`: add `[build]` and `[dev]` of req 1.3, keep `[functions]`.
  - `scripts/check-bundle.mjs`; `test/source-guard.test.ts` and the theme CSS test; X12.
  - Check: `npm run build:web` passes and prints the bundle size (note it in open questions); `npm run typecheck` passes.
  - _Requirements: 1.1-1.4, 1.6, 10.2, 11.1, 12.3, 12.4_

- [x] 5. Display helpers (`src/lib/display.ts`)
  - `displayText`, `localDate`, `plural`, `mapCounts`, `servedByLine`, `gradedByLine` (provider names `Gemini`, `NVIDIA`, `OpenRouter`; lines of req 4.5, 5.3).
  - Tests: X8, X9; property W9.
  - _Requirements: 3.1, 4.5, 5.3, 10.1_

- [x] 6. API client (`src/lib/api-reply.ts`, `src/lib/api.ts`)
  - `readApiReply`, `parseRetryAfter`, `failureMessage`, `failureReason` (design "Reply reading", "Failure messages"); `postStructure`, `postQuiz`, `postGrade` with injected `fetch`.
  - Tests: X1, X2, X3, X11; properties W2, W4, W5.
  - _Requirements: 8.1-8.6_

- [x] 7. Paste check (`src/lib/paste.ts`)
  - `checkPaste` (design "Paste check").
  - Tests: X4; property W3.
  - _Requirements: 2.2, 2.3; open question 4_

- [x] 8. Stored state (`src/lib/stored-state.ts`, `src/lib/storage.ts`)
  - `STORAGE_KEYS`, `parseStoredState`, `LastResultSchema`, `parseLastResult`, `ConsentSchema`, `parseConsent`; `safeStorage`.
  - Tests: X5, the `safeStorage` part of X11; properties W6, W10.
  - _Requirements: 9.1-9.6_

- [x] 9. Answer flow (`src/lib/answer-flow.ts`) and web generators (`src/lib/test-support/arb.ts`)
  - `MAX_FLOW_ITEMS`, `startFlow`, `flowReducer`, `toSession` (design "Answer flow").
  - Tests: X6; property W7.
  - _Requirements: 4.3-4.6, 6.2; open question 11_

- [x] 10. Question targets (`src/lib/question-target.ts`)
  - `entryAnchorId`, `questionTarget` (design "Question targets").
  - Tests: X7; property W8.
  - _Requirements: 3.2, 4.2, 5.4_

- [x] 11. Screens and demo
  - `src/demo/demo-files.ts`, `src/demo/PROJECT.md` (open question 13), test X13. Screens: Summon (req 2), Structure map (req 3), Quiz (req 4), Results (req 5), Review (req 6), Project (req 7); `top-bar`, `consent-panel` (D1), `grounded-in`, `question-view`. Components only call lib and core functions; requests through `api.ts`, storage through `safeStorage`.
  - Check: `npm test`, `npm run typecheck`, `npm run build:web` (bundle check passes). Start `npm run dev -w @seance/web` once to see that the page loads (API calls fail with the "not available here" message under plain Vite; that is expected).
  - _Requirements: 1.5, 2-7, 10.1, 10.3, 11.2, 11.3_

- [ ] 12. Manual check (Vedant runs it)
  - `npm run build:web`, then in `apps/web`: `npx -y netlify-cli@27.20.1 dev` with a local `apps/web/.env` holding real keys (never committed); open `http://localhost:8888`.
  - Checklist:
    1. Summon the demo project: the Structure map screen shows 4 files and the summary line before any question.
    2. Summon the questions: 5 questions under `The spirits ask...`, each with a `Grounded in` box naming a file and, where it fits, a function.
    3. Answer all, including the explain question: score and feedback appear; Results show `Questions by {Provider} ({model})`.
    4. Results add cards for misses; reload the page: the Review count is kept; `Banish doubts` on Review asks them with reshuffled choices.
    5. Paste a small `.ts` file: the consent panel appears; `Cancel` sends nothing (DevTools Network shows no `/api` request); `Yes, send` shows its map.
    6. Paste about 150 KB: the too-large message shows and no request is made.
    7. Without keys in `apps/web/.env` (restart `netlify dev`): Results show `Questions from the code structure (AI unavailable)`; the explain answer shows `rough keyword grade`.
    8. DevTools offline after the map: `Summon the questions` gives local questions and `Seance API unavailable (network)`.
    9. Set `seance:v1:state` to `{` in DevTools and reload: the app works, Review shows no cards.
    10. Keyboard only: Tab through Summon, the quiz choices and Results; a focus ring is visible on every control.
    11. Private window: the demo run works.
  - If `netlify dev` waits forever for port 5173, apply open question 9 and re-run. Note anything found in `requirements.md` open questions as "(found during manual check)".
  - _Requirements: 1.2, 1.3, 2-9, 11.2, 12.5_

- [x] 13. Docs and commit
  - Update `PROJECT.md` (Task 9 status; Features row "Web app" -> done, manual check pending if not yet run; folder structure line for `apps/web/`; a "Key decisions" entry: map via `/api/structure` and no Babel in the bundle, D1-D3 as decided, `seance:v1:*` keys, local fallbacks, CSP left to Task 10) and `docs/KIRO_USAGE.md` (which Kiro feature helped). Add anything found during the build to `requirements.md` open questions as "(found during build)".
  - Once `npm test` and `npm run typecheck` pass: stage files by name (never `.env`, never `dist/`), commit `Task 9: web app`, `git push origin main`.
