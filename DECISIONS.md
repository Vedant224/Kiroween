# DECISIONS.md
Decision log. After every task the AI agent adds one entry at the end of this file. Seance reads it: `seance sync` warns when a task added none, and `seance quiz` can ask about the latest one.
Format of an entry: a heading `## YYYY-MM-DD Task <id>: <title>`, then these six bullets in this order (write `none` when there is nothing to say): `- Built:` what was built and how; `- Stuck:` where it got stuck; `- Options:` the options considered; `- Chose:` what was chosen; `- Why:` why; `- Open questions:` questions for the user.
<!--
## YYYY-MM-DD Task <id>: <short title>
- Built: <what was built and how>
- Stuck: <where it got stuck, or none>
- Options: <option A; option B>
- Chose: <the option taken>
- Why: <the reason>
- Open questions: <questions for the user, or none>
-->

## 2026-11-26 Task 1: Repo foundation and Kiro setup
- Built: npm workspaces repo with steering docs (44 always-on lines), architect, builder and reviewer agents, three hooks (test-core-on-save, log-usage, commit-after-task) and pinned dependencies.
- Stuck: npm 12.2.3 crashed on install (arborist `edgesOut`). The latest vitest, fast-check and @types/node were 1 to 4 days old, and 4 transitive packages were under 7 days old.
- Options: Newest versions vs older pinned versions; for the transitive packages, accept them vs pin older ones with `overrides`.
- Chose: Older pinned versions, `overrides` in package.json for the 4 transitive packages, and `npx -y npm@11.21.3 install`.
- Why: The security rule avoids versions published in the last 7 days, and the installed npm crashes.
- Open questions: none

## 2026-11-26 Task 2: Review engine (SM-2, gate, scoring)
- Built: `sm2.ts`, `gate.ts` and `scoring.ts` in packages/core with 56 tests (examples plus 18 fast-check properties).
- Stuck: Property P8 (all correct gives score 1) is false for an empty quiz. The reviewer found that the spec's own ease example used q=4, which cannot fail, and that a card with interval 0 stayed due forever.
- Options: For an empty quiz with stray answers: throw, or return the empty result first.
- Chose: Return the empty result first (design step 1); round the quiz score to 4 decimals.
- Why: It follows the design, and rounding makes E3 and a 0.7 pass mark compare exactly with `toBe`.
- Open questions: none

## 2026-11-26 Task 3: Structure map and structural questions
- Built: `structure-map.ts` (Babel AST to a sorted, deterministic map) and `structural-questions.ts` (six templates, FNV-1a hashing; seed picks the questions, attempt only reshuffles choices).
- Stuck: Review measured the generator as quadratic (22 s for 4,000 functions). Babel's parser overflows at about 500 nesting levels. Some wrong answers were really correct (a `caller` case).
- Options: `@babel/parser` 8.1.2 (needs Node >= 22.18, we have 22.17.1) vs 7.29.14; recursion vs an explicit stack for the call walk.
- Chose: `@babel/parser` 7.29.14 and an explicit stack with `VISITOR_KEYS`, so `@babel/traverse` is not needed.
- Why: The newer parser needs a newer Node, and our own code then does not overflow on deep nesting.
- Open questions: none

## 2026-11-29 Task 4: AI provider chain
- Built: Pure parts in core (`ai-schemas.ts`, `ai-check.ts`, `ai-prompts.ts`) and the network parts in packages/ai (`providers.ts`, `chain.ts`, `quiz.ts`, `grade.ts`).
- Stuck: First live test: 8 s per provider was too short, and an NVIDIA reasoning model spent its whole 2,000-token budget thinking. Review found a regex that froze for 3.3 s and an evidence-rule bypass.
- Options: Plain `fetch`, the `openai` SDK, the Vercel AI SDK or LangChain.
- Chose: `openai` 7.62.0 with our own chain code; 15 s per provider, 30 s total, max_tokens 6,000 (quiz) and 1,500 (grade), order Gemini, NVIDIA, OpenRouter.
- Why: `openai` has no dependencies of its own and has npm provenance. LangChain would add more packages, and the fallback chain has to be our own testable code. The limits come from the live test.
- Open questions: none

## 2026-11-29 Task 5: seance init
- Built: Core: markers, write plan with manifest hashes, checklist, project detection, templates and the dependency guard. CLI package with commander 15.1.0 and @inquirer/prompts 8.7.5; `init` writes 11 files.
- Stuck: The dependency guard took four review rounds (about 400 credits, 3 hours). Reviews also found non-UTF-8 files rewritten with U+FFFD and a write through a symlinked `.kiro`.
- Options: Read a shell command as one shell, or as both bash and PowerShell; take the description from package.json under `--yes`, or not.
- Chose: The guard reads every command twice and blocks when either reading blocks; `--yes` leaves the description undecided unless `--description` is given.
- Why: Bash and PowerShell disagree on `\` and backtick. A package.json description is someone else's sentence and goes into always-on steering.
- Open questions: none

## 2026-11-29 Task 6: seance sync
- Built: `seance sync`: asks git what changed, updates the auto section of PROJECT.md (latest-change table and 10 changelog lines) and saves a pending structural quiz in `.seance/state.json`.
- Stuck: Review found a blocker: a planted `git.exe` in the repo root runs on Windows. The first sync on a clean tree recorded no baseline, and paths over 500 characters broke later syncs.
- Options: AI in sync or none; changes as committed only, working tree against the last synced commit, or working tree against HEAD.
- Chose: No AI in sync; working tree against the last synced commit minus files whose hash is unchanged.
- Why: The AI quiz is made at `seance quiz` time on the same files, so the hook stays a few seconds, offline and free. The chosen base works in both hook orders and without commits.
- Open questions: none

## 2026-11-30 Task 7: seance quiz and seance review
- Built: `seance quiz` (map summary first, then 5 questions, gate, SM-2 cards for misses) and `seance review` (due cards with the stored question and reshuffled choices).
- Stuck: Review: an answer could reach the AI without the notice, `seance sync` put Seance's own guard script into the quiz, and the path-escape test could not fail.
- Options: Which questions become cards (only misses, or the user rates each miss); how the strict gate retakes; what review asks.
- Chose: Only missed questions become cards; a strict fail exits 1 and the retake is another run; review repeats the stored question.
- Why: A rating prompt adds one more question per miss and beginners tend to rate themselves too high.
- Open questions: none

## 2026-11-30 Task 8: Hosted backend (Netlify Functions)
- Built: `POST /api/structure`, `/api/quiz` and `/api/grade` as Netlify Functions with capped zod schemas, a 100 KB streamed body cap and two rate-limit layers; the CLI uses it when `SEANCE_API_URL` is set.
- Stuck: Review found a mojibake byte-count test that could not fail, the CLI trimming files before the consent question, and a hosted reply with more than 5 questions accepted.
- Options: Ask before sending code or not; Netlify's own per-IP rule, an in-memory counter or both; hosted AI limits.
- Chose: Ask once per run before sending code; both rate-limit layers; 10 s per provider and 20 s per chain. No new package: a local context type and `netlify-cli` 27.20.1 through npx.
- Why: Code leaves the machine, so the user decides. The limits keep a request inside the Netlify function limit with room to spare.
- Open questions: The manual `netlify dev` check is still pending (user).

## 2026-11-30 Task 9: Web app
- Built: React app in `apps/web/src/`: Summon, Structure map, Quiz, Results, Review (SM-2 in localStorage) and Project screens, with zod-checked requests, replies and stored data.
- Stuck: Review found localStorage validated by hand instead of zod, a bundle guard a Babel upgrade could disable, and choices that lost keyboard focus.
- Options: Ask before every Summon of pasted code or not; build the map in the browser or on the server; retake with reshuffled or new questions.
- Chose: Ask before every Summon of pasted code; build the map on the server (`/api/structure`); retake reshuffles the same questions.
- Why: The browser bundle stays free of Babel (about 395 KB, 124 KB gzip), and a retake needs no AI call.
- Open questions: The browser check with `netlify dev` is still pending (user).
## 2026-12-01 Task 13: Decision log
- Built: Steering rule and `DECISIONS.md` template from `seance init`, a parser in `core/decision-log.ts`, a `sync` warning when no new entry was added, and one AI quiz question about the latest entry (local chain and hosted `decision` field). Specs first in five specs, then code, one review round.
- Stuck: A decision question listed after 3 code MCQs was dropped by the MCQ cap; the reviewer found it.
- Options: Rule in a new steering file or in the existing `seance-project.md`; decision question with or without AI; count it inside the 3-MCQ cap or give it a reserved slot.
- Chose: Existing steering file, AI-only question, reserved slot that replaces one code MCQ.
- Why: Fewer generated files, the structural fallback stays exactly as before, and the model's ordering no longer decides whether the question survives.
- Open questions: All 11 defaults were taken while Vedant was away; see "Decisions to review" in TEST_PLAN.md.
## 2026-12-01 Task 11: MCP server and Seance power
- Built: `seance mcp` (stdio, @modelcontextprotocol/sdk 1.32.2) with five tools, pure session and view logic in core, handlers with injected deps, a stdio integration test, `packages/power/` and the `seance-tutor` agent wired to the tools.
- Stuck: The first build's question ids contained the correct answer. Kiro's permission rules block agent writes to `.kiro/settings/`, so this repo's `mcp.json` could not be created. `cross-spawn` older than 7 days has a critical Windows advisory.
- Options: For the server: AI questions or structural only; review through MCP or CLI only. For cross-spawn: 7.0.6 (old, vulnerable, audit fails), 7.1.2 (patched, 2 days old), or skip the job.
- Chose: Structural questions with no network, review stays in the CLI, opaque ids `q1..qN`, cross-spawn 7.1.2 as a recorded exception, and `mcp.json` left for Vedant to create by hand.
- Why: The calling agent is already an AI and the server stays offline and free. A known critical advisory outweighs the 7-day freshness rule, and the SDK uses cross-spawn only in its stdio client, which the server never runs.
- Open questions: Keep the cross-spawn 7.1.2 exception? Create `.kiro/settings/mcp.json` (content in TEST_PLAN.md).
## 2026-12-01 Task 12: Test plan and submission docs
- Built: `TEST_PLAN.md` (step-by-step manual tests for init, the dependency guard, sync, the decision log, quiz, review, MCP via `seance-tutor`, the web app and the hosted API, plus "Commands for Vedant" for Netlify and npm), `README.md`, `packages/cli/README.md`, `DEVPOST.md`, `VIDEO_SCRIPT.md`, and every section of `docs/KIRO_USAGE.md` filled from the task log.
- Stuck: Nothing could be checked against a live site or a published package, and `netlify dev --filter` and publishing from `packages/cli` could not be run. Writing the plan showed that setting `DEFAULT_API_URL` breaks `hosted-api.test.ts` and some quiz/review tests.
- Options: Keep `TEST_PLAN.md` at the root or move it to `docs/`; upload every `.env` variable to Netlify or only the provider ones; add an npm README or publish with none.
- Chose: Root `TEST_PLAN.md`; upload only `GEMINI_*`, `NVIDIA_*`, `OPENROUTER_*` with a loop that prints names only; a short `packages/cli/README.md`; every live-URL or after-publish item marked TODO.
- Why: PROJECT.md and the specs already link the root file. The CLI timeout values in `.env` would raise the hosted limits to their caps. An empty npm page would hide what the package does and what it sends.
- Open questions: The 10 defaults in TEST_PLAN.md "Decisions to review" items 20-29; an agent task to make the tests accept a set `DEFAULT_API_URL` after deploy.

## 2026-12-02 Manual test fixes
- Built: eight fixes after Vedant's manual test pass, specs first (each marked "changed Dec 2 after manual test"). MCP: choices are `[{ number, text }]` from 1 and `submit_answer` takes `choiceNumber` or `choiceText`; `choiceIndex` is rejected. Quizzes: a repeated (concept, subject) is dropped when AI and structural questions are merged, the structural generator prefers unused subjects, and a review card is never added twice for the same concept and prompt. AI questions of call-graph, classes, exports, imports and async-functions must offer only names, paths or import sources of the map as choices. The quiz prompt now says to mention only given files and never claim a file read or write that is not in the code. `import-from` asks only about named imports. Counts are pluralised. A blank explain answer scores 0 locally with "No answer was given." in the CLI, MCP and web app, with no notice and no provider or API call. The tutor description, init tips, README and power skill say to pick `seance-tutor` in the agent selector.
- Stuck: nothing blocked. Manual testing found five problems that about 1,500 automated tests did not: the MCP off-by-one, duplicate questions, a built-in name as a choice, the bad `fs` import question and the Netlify 404 (fixed in 81bcc22).
- Options: for the MCP answer, keep `choiceIndex` and only change the prompt, accept both, or replace it with `choiceNumber`/`choiceText`. For repeated subjects, drop duplicates only at merge time, or also spread the structural questions. For built-in names, check every choice or only backticked ones.
- Chose: replace `choiceIndex` (a stale agent gets an error, not a shifted answer); drop at merge time and also spread subjects in the generator; check every choice of the five name concepts, with Yes/No/True/False and import sources allowed.
- Why: a prompt change alone cannot be tested and an agent can still count wrong; numbers in the tool result remove the counting. Rejecting the old field is safer than accepting a number that may be 0-based.
- Open questions: what-if questions can still claim a real file that a function does not touch (ai-chain open question 32). Check in the Kiro IDE that the tutor now scores the picked number correctly and that picking `seance-tutor` in the selector keeps the conversation going.

## 2026-12-02 Task 10: deploy and final pre-publish changes
- Built: the live site at https://seance-kiroween.netlify.app, built by Netlify from GitHub (the three `/api/*` routes return 200). `DEFAULT_API_URL` is that origin, so `seance quiz` and `seance review` offer the hosted API when there is no `SEANCE_API_URL` and no own keys, and ask first as before. The tests inject the default (`QuizDeps.defaultApiUrl`, `null` = none). The web Review screen shows "Practice now" when cards exist but none is due: one review run over all valid cards, oldest due date first, at most 20, updated with the same SM-2 function. The README, CLI README, Devpost text, video script, test plan and KIRO_USAGE carry the live URL; the privacy notes say the CLI offers the hosted API by default.
- Stuck: three things. Netlify ignored function configs written with `satisfies` (404 on `/api/*`). Deploys from Windows broke: npm workspace junctions were zipped as absolute `D:/` symlinks, so the functions could not find `@seance/ai` (502). Kiro blocked the agent from uploading the provider keys to Netlify.
- Options: deploy from Windows with the CLI and copy the packages by hand; use Netlify's GitHub build; vendor core and ai into the function bundle. For the default URL: a constant that tests must stub, or an injected dependency. For "Practice now": all cards, or all cards capped at the review limit.
- Chose: Netlify's GitHub build; Vedant uploaded the keys himself. `DEFAULT_API_URL` as a constant plus an optional `defaultApiUrl` dependency of the quiz and review commands (missing = the constant, `null` = none, set by the test helpers). "Practice now" over all valid cards capped at 20 like a due review.
- Why: Netlify's Linux build creates the workspace links itself, so nothing is hand-copied. Injecting the default keeps every test off the real URL, and a missing dependency still means the real default in the shipped CLI. The cap keeps a session short and matches `seance review`.
- Open questions: the CLI has no saved-consent option, so it asks every run (as before). With more than 20 cards, "Practice now" shows only the 20 oldest-due ones. npm publish, video and social post are still to do (user).
