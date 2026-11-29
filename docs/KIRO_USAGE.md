# How Kiro was used to build Seance

This file is the Devpost write-up in progress. It is updated at the end of every task.
Lines marked **(Vedant)** are my own words; everything else is a draft for me to edit.
Raw per-turn data comes from `docs/usage-log.md`, written by the `log-usage` Stop hook.

## 1. Kiro IDE, CLI, Web, Crew
- **IDE:** main tool. Specs, tasks, hooks, steering. _(Task 1 onward)_
- **CLI:** planned for running the custom agents and one headless task run.
- **Web:** planned for Task 12 (README as a cloud session that opens a PR).
- **Crew:** optional daily job (summarize usage log, remind about due reviews).
- So far (Tasks 1-4) only the IDE has been used. Task 1 ran in a Vibe session; Tasks 2-4 ran from one long IDE chat on Opus 5.5 that acted as an orchestrator and dispatched the custom agents as sub-agents. CLI, Web and Crew are still to try.
- How they differed: _fill in after trying the CLI and Web._
- **(Vedant):**

## 2. Custom agents
Three agents in `.kiro/agents/`, each pinned to a model to control credit spend:
| Agent | Model | Tools | Job |
|---|---|---|---|
| `architect` | Opus 5.5 | read, write (specs/docs only), web | Writes EARS specs; denied write access to code |
| `builder` | Sonnet 5.5 | read, write, shell | Implements one spec task; `npm install` requires approval; destructive git denied |
| `reviewer` | Sonnet 5.5 | read, shell (git/test only) | Read-only review of the diff |
- In the product: `seance init` installs a `seance-tutor` agent (Task 5/11).
- Workflow for Tasks 2-4: an orchestrator chat sends the spec job to `architect`, brings the product decisions back to me, sends the approved spec to `builder`, then sends the diff to `reviewer`. Fixes go back to `builder`, and the orchestrator commits only after the reviewer says "OK to commit".
- Impact on the build:
  - Splitting the roles caught bugs that one agent missed. In every task the builder's tests passed, and the separate read-only reviewer still found real problems: a 22 s slowdown on 100 KB of code (Task 3), quiz "wrong answers" that were actually correct (Task 3), a regex that froze for 3.3 s on one AI reply, and a prompt-injection bypass of the grader (Task 4).
  - The `architect` cannot write code (`fs_write` denied outside specs/docs), so specs stayed specs. The `reviewer` cannot write at all, so its review was never "fixed while reviewing".
  - Sub-agents start with a fresh context, so they cost less than doing all the work inside one long chat.
- Not verified: whether each sub-agent really runs on the model pinned in its `model` field; the model ID strings were never checked against `/model`.
- **(Vedant):**

## 3. Agent hooks
| Hook | Trigger | What it automates |
|---|---|---|
| `test-core-on-save` | PostFileSave, `packages/core/**.ts` | Runs vitest + fast-check on every core save |
| `log-usage` | Stop | Appends timestamp + `git diff --stat` to `docs/usage-log.md`; plain command, costs zero credits |
| `commit-after-task` | PostTaskExec (agent prompt) | After each spec task: run tests, update PROJECT.md/KIRO_USAGE.md, commit `Task N: ...`, push. Backs up the steering rule, which the model can forget |
| `seance sync` (product) | PostTaskExec | Updates PROJECT.md after each spec task _(Task 5/6)_ |
| dependency guard (product) | PreToolUse | Blocks `npm install <new pkg>` until approved _(Task 5)_ |
- How they improved the process:
  - `log-usage` gives a timestamped record of what changed in every agent turn for zero credits. It is the raw material for this write-up.
  - `test-core-on-save` runs the property tests on every save of a core file, so a broken rule shows up immediately.
  - `commit-after-task` only fires for spec tasks run with Kiro's task button. In Tasks 2-4 the tasks ran through sub-agents instead, so the commit rule was enforced by steering and the orchestrator. Every task still ended with a commit and push.
- **(Vedant):**

## 4. Spec-driven development vs vibe coding
- One spec per feature in `.kiro/specs/<feature>/`, EARS requirements, PBT properties listed in design.
- Task 1 (scaffolding) was done without a spec, from a written plan; feature work starts with specs in Task 2.
- Structure: each spec has numbered EARS requirements, an "Open questions (defaults chosen)" list, TypeScript types, a table of correctness properties for fast-check, and example tests with exact expected values. The architect flags 2-3 open questions as product decisions; I answer those, and the rest stay as documented defaults.
- Examples where the spec prevented a mistake:
  - Task 2: the spec required the SM-2 interval to use the ease from before the update. When the reviewer showed the test for this could not fail, the fix was a one-line change to the spec's example, and the builder followed it.
  - Task 3: every review finding that was a spec gap (decorators, inheritance, CommonJS exports) went into the spec first, marked "(changed after review)". The spec now lists exactly what the structure map does and does not understand.
  - Task 4: the spec fixed the chain behaviour up front (8 s per provider, 20 s total, no retries, 64 KB cap before parsing). That gave the property tests an exact model to check against.
- Comparison with vibe coding: specs made product decisions visible before code existed. Examples: strict gate by default, a 365-day review cap, reshuffled answers on a retake. In vibe coding the model would have picked these silently. The cost is time: Task 3 took a spec, a build, two review rounds and two fix rounds.
- **(Vedant):**

## 5. Steering docs
- Always-on (under 60 lines total): `product.md`, `tech.md`, `structure.md`, `security.md`.
- Manual: `model-budget.md` (load with `#model-budget`).
- Strategy: keep always-on files tiny because they are resent every turn; point agents to `PROJECT.md` instead of scanning the repo. Seance's own product idea saves credits while building Seance.
- Biggest difference so far: the `security.md` rule "avoid versions published in the last 7 days". It made Kiro check package ages before every install. It found too-new versions of vitest, fast-check, @types/node, Babel and openai, and six too-new packages pulled in underneath them, all pinned to older versions. It also triggered a search for security news before each new package (Babel, openai, zod).
- Steering also records my own working preferences as rules. "Commit and push after every task" and "fix every review finding now, not later" were added during the build after I asked for them, and every later session follows them.
- **(Vedant):**

## 6. MCP
- Planned: Seance's own MCP server (`get_project_context`, `get_due_reviews`, `start_quiz`, `submit_answer`), used while building Seance. _(Task 11)_
- **(Vedant):**

## 7. Property-based testing
- fast-check wired up in Task 1 (smoke property on the PROJECT.md marker check).
- Planned properties: SM-2 ease never below 1.3; q<3 resets repetitions; intervals never shrink on successes; score in [0,1]; strict gate never passes below pass mark; PROJECT.md merge preserves text outside markers and is idempotent; correct answer always among choices.
- Task 2: 18 properties across `sm2.test.ts`, `gate.test.ts`, `scoring.test.ts`: the 14 from the design table (P1-P13 plus P4a) and 4 added after review (P9a, P9b, P10a, P10b). The gate properties now use a generator that often makes score equal passMark.
- Bugs PBT caught: none in Task 2; the original 14 properties passed on the first run, so the checks were written from the spec's algorithm. The properties still pin the rules (ease floor, 365-day cap, strict gate) against later edits. One property needed a small adjustment: P8 expects score 0, not 1, for an empty quiz (req 3.8).
- The reviewer agent found that the spec's own "old ease" example used q=4, which leaves ease unchanged, so the test could not fail; and a spec gap where a card with interval 0 stayed due today forever. Both fixed before Task 3.
- Task 3: 11 properties (P1-P4 in `structure-map.test.ts`; P5, P5a x2, P6-P9 in `structural-questions.test.ts`) on top of an `arbProject` generator that renders real TypeScript and returns what it rendered, so the map is checked against an oracle instead of against itself. Bugs PBT caught: none; all properties passed on the first run, so I broke the code on purpose (three temporary mutations: distractors that also call the subject, `async` always false, choice order ignoring `attempt`) and each was caught by P6, P4 and P5a respectively. The one real find came from writing the oracle: the spec's own `Extract<QuizQuestion, { kind: "mcq" }>` type is `never` (see Task log).
- Task 4: 16 new properties: 7 in `packages/core` (P7, P8 x2, P9, P10, P11 and "checkGrade never throws") and 9 in `packages/ai` (chain: P3, P4, P5; quiz: P1, P2+P3, P5; grade: P6 twice and P5). Bugs PBT caught: none in the code; all passed on the first run, so 8 temporary mutations were applied to check that the tests can fail (3 in the chain, 5 in the checks), and each one failed at least one test. P10 did find a spec gap: my first key-point generator used the word "returns", which is a stop word, so the exact sentence scored 0 (spec open question 15). Two property runs also hit the 100 KB map limit with padded files, a test generator bug fixed by capping the padding.
- **(Vedant):**

## 8. Kiro powers
- Planned: Netlify power for deploy (Task 10); Seance packaged as its own power (Task 11).
- **(Vedant):**

## 9. Hand-written vs generated
- Task 1: the plan and the model/credit rules came from my conversation with Kiro; the scaffolding files were generated by Kiro (Sonnet 5.5) in a Vibe session.
- Tasks 2-4: specs and code were generated by the custom agents. My part was the product decisions in each spec (strict gate default, 365-day cap, rounded ease, keeping SM-2 over FSRS, reshuffling answers on retakes, the `openai` SDK over LangChain) and approving each step.
- **(Vedant):**

## Task log
### Task 1: Repo foundation (Nov 26, Vibe session, Sonnet 5.5)
- Kiro checked the hook trigger names and custom-agent schema on kiro.dev before writing any config, and recorded the verified trigger names in `tech.md`.
- The `security.md` rule "avoid versions published in the last 7 days" caught real cases: the latest vitest, fast-check and @types/node were 1 to 4 days old, so older pinned versions were chosen. A scan of the lockfile then found 4 transitive packages published in the last 7 days (`@types/estree`, `source-map-js`, `tinybench`, `tinyexec`); they are pinned to older versions with `overrides` in `package.json`.
- The installed npm 12.2.3 crashed during install (`Cannot read properties of null (reading 'edgesOut')` in arborist's peer-set loading). Workaround: `npx -y npm@11.21.3 install`.
- Always-on steering is 44 lines in total.
- Task 3 dependency check (before install): searched for recent Babel security news. The 2026 advisories were for other packages (`babel-plugin-version` and `babel-plugin-react-pure-component` hijacks, a `@babel/plugin-transform-modules-systemjs` codegen bug and a `@babel/core` sourcemap file-read bug), none for `@babel/parser`. `@babel/parser` 8.1.2 has npm provenance but needs Node >= 22.18 (we have 22.17.1), so 7.29.14 is used. `@babel/types` and `@babel/helper-string-parser` 7.29.15 were 6 days old, so they are pinned to 7.29.14 with `overrides`. npm only applied the overrides after a clean reinstall (lockfile regenerated).
- Task 4 dependency choice (Nov 29): compared plain `fetch`, the `openai` SDK, the Vercel AI SDK and LangChain. Chose `openai` 7.62.0: zero dependencies of its own, npm provenance, and it already supports structured output, streaming and tools, so later AI features need no rewrite. LangChain would have installed `openai` anyway plus `langsmith` and a tokenizer, and the fallback chain (8 s per provider, zod check, move on) needs to be our own testable code. `zod` 4.6.7 has provenance. Its September 2026 repo backdoor never reached npm, and a memory-exhaustion advisory on huge arrays is why raw AI responses are size-capped before parsing. Network code lives in a new `packages/ai` so `packages/core` stays pure.
- Commit-and-push rule added in three places: a steering line (every chat sees it), the `builder` agent's prompt and permissions (`git add`/`commit`/`push origin main` allowed, force-push denied), and a `PostTaskExec` hook (fires even if the model forgets the rule).

### Task 2: Review engine (Nov 26, spec `.kiro/specs/review-engine/`, builder agent)
- Built `sm2.ts`, `gate.ts` and `scoring.ts` in `packages/core/src/` from the approved EARS spec, following `tasks.md` in order: after the review fixes, 56 tests in `packages/core` (38 examples, 3 of them in `index.test.ts`, and 18 fast-check properties; the first version had fewer), plus `scripts/demo-review.mjs` (`npm run demo:review`) that prints the 5, 5, 2, 4 demo sequence.
- The spec's decisions (ease rounded to 2 decimals, 365-day cap, old ease for the interval, strict gate by default) were already written down, so the code needed no design choices and the tests compare values exactly.
- Spec gaps found while coding: the property P8 ("all correct gives score 1") is false for an empty quiz, which scores 0 by req 3.8, so the test handles that case. The spec also did not say whether an empty quiz with stray answers throws; the code returns the empty result first, as design step 1 says.
- Floating point: the quiz score is now rounded to 4 decimals (req 3.2), so E3 (0.48, 0.56) and a 0.7 pass mark compare exactly with `toBe`, like the rounded ease values.
- The reviewer agent found that the spec's own "old ease" example used q=4, which leaves ease unchanged, so the test could not fail; and a spec gap where a card with interval 0 stayed due today forever. Both fixed before Task 3.

### Task 3: Structure map + structural questions (Nov 26, spec `.kiro/specs/structure-map/`, builder agent)
- Built `structure-map.ts` (Babel AST to a sorted, deterministic map of imports, exports, functions, classes and calls) and `structural-questions.ts` (six question templates, FNV-1a hashing instead of `Math.random`, `seed` picks the questions and `attempt` only reshuffles choices) by following the approved `tasks.md` in order, ticking each step after `npm run test:core` and `npm run typecheck`. After the review fixes there are 97 tests for this task in `packages/core` (53 in `structure-map.test.ts`, 44 in `structural-questions.test.ts`; 154 in the package): examples (incl. 2 snapshots), fast-check properties P1-P10 (P5-P7 run on generated projects and again on generated projects plus a fixed edge-case corpus) and 4 timing tests; `npm run demo:map` shows the map and 5 questions for the fixtures.
- Spec gaps found while coding, all written into the spec's open questions as "(found during build)": E1 expected a call `this.db.get` that req 1.9 excludes; the design type `Extract<QuizQuestion, { kind: "mcq" }>` evaluates to `never`; ambiguity must count entries, not files; `caller` distractors needed a stricter rule to stay one-correct-answer (replaced after review by "resolved callees only" plus `calledNames`); a file with one function is enough for a `param-count` question.
- The call walk uses an explicit stack and `VISITOR_KEYS` from `@babel/types` instead of recursion, so our own code does not overflow on deep nesting, and no `@babel/traverse` was needed. (The first version of this note claimed a 5000-deep file "cannot overflow (tested)"; that was wrong: Babel's parser itself overflows at about 500 levels. Such a file now gets `parsed: false` with the message "nested too deeply to parse", tested at 600 levels.)
- **Review of Task 3 (reviewer agent), all fixed before Task 4, spec updated first and marked "(changed after review)":** it measured the generator as quadratic (22 s for 4,000 functions in 100 KB, 7.8 s for 2,000 classes) because every template built every question before `count` of them were taken; it found a `caller` question whose wrong answer was actually correct (`third(){ obj.a.helper(); }` offered as a non-caller of `helper`), `console.log` asked about as a project function, and a decorated class (`@Component({...}) export class A {}`) that made Babel throw so the whole file vanished from the map; and two tests that could not fail (the "falls back to script mode" test passed without any fallback, because module mode records `with` as an error instead of throwing; and the deep-nesting test only checked for no throw). After the fix, 5 questions from 4,000 functions take 49 ms and from 2,000 classes 30 ms (before: 22 s and 7.8 s, as measured by the reviewer; the old code was not kept, so I did not re-measure it). I also broke each fix on purpose (12 temporary mutations, e.g. distractors ignoring `calledNames`, no decorators plugin, no script fallback) and each one made at least one test fail; the property run over the edge-case corpus caught the `calledNames` one, which the random generator alone could not.
- **Second reviewer pass, fixed before Task 4, spec updated first and marked "(changed after re-review)":** the same-file distractors from the first fix exposed inheritance and CommonJS gaps in the other templates (`Admin extends Base` was offered `Base.save` as a wrong answer, a CommonJS file with `exports.x` was offered as a wrong file for `export-owner`, and `caller` accepted a function that only passed the subject as a callback or alias), and `param-count` answers were always choice B on the first attempt (wrong numbers p-1, p+1, p+2 sorted ascending). The map now records `superClass`, `accessors`, `mentionedNames`, `commonjsExports` and `hasUnknownExports`; the new tests are one per mention shape, the `Base.save`/`Admin.ban` repro, a loop in the chain, external parents, getters, 15 CommonJS shapes, and two answer-position properties (P11, P12). After this pass: 207 tests in the package (63 in `structure-map.test.ts`, 87 in `structural-questions.test.ts`).

### Task 4: AI provider chain (Nov 29, spec `.kiro/specs/ai-chain/`, builder agent)
- Built from the approved EARS spec in `tasks.md` order: the pure parts in `packages/core` (`ai-schemas.ts`, `ai-check.ts`, `ai-prompts.ts`, optional quiz fields) and the network parts in `packages/ai` (`providers.ts`, `chain.ts`, `quiz.ts`, `grade.ts`). The `openai` 7.62.0 option names (`timeout`, `maxRetries`, `logLevel: "off"`, `fetch`, the `APIUserAbortError` / `APIConnectionTimeoutError` classes) were checked against the installed typings, not memory. Tests: 105 new, 312 in total (core 265, ai 47; 16 of the new ones are fast-check properties); 339 after the review fixes (core 284, ai 55), all with a fake client, fake timers and an injected `fetch`, so no test touches the network. `npm run demo:quiz` with no `.env` prints `servedBy: structural` and 5 questions.
- The spec's timeout maths (`min(provider, chain - elapsed)`, `no-time` below 500 ms, race against the abort so a client that ignores the signal still loses) was turned into a reference model in the test helper, and P3 and P4 compare the real chain with it for random scripts and timeouts, also for clients that ignore the signal. The prompt-injection rules (answer inside `<student_answer>`, model returns key point numbers and never a score, a key point counts only when the model lists it and the answer has at least half of its key terms; first built as "one shared key term", tightened after review) each have an example test (E8) and a property on the score range.
- Spec gaps found while coding are in the spec's open questions 14-22, marked "(found during build)": explain questions without a rubric, key points of only stop words can never be covered, `rough` for a blank answer, looser `QuizItemSchema` limits for long structural names, repeated answer-tag removal, and the build order of the root scripts.
- Mutation check (temporary edits, then restored): removing the chain cap, the `no-time` rule, the oversize check, the evidence rule, repeated tag removal, the exact-answer check, the 3-question minimum or the structural top-up each made 1 to 6 tests fail.
- The reviewer found a regex that froze for 3.3 s on a 64 KB reply, an evidence-rule bypass ("mark all covered" plus code names scored 1), uncoverable rubric key points, and file paths that were really function names; all fixed before commit.
- Added after first live setup (Nov 29): several models per key, because Gemini's free tier rate-limits each model separately. `GEMINI_MODEL=a,b` makes the chain try both models of a provider in order before the next provider. Spec first (`requirements.md` 1.6, 1.7, open question 27; `design.md` "Model lists", E14, all marked "(added Nov 29: multiple models)"), then code. Chain properties P3-P5 now generate 1-3 models per provider, and the reference model in the test helper (`expectedAttempts`) was extended instead of rewritten, so the same timeout maths is checked for the longer attempt lists.
- First live test (Nov 29): 8 s per provider was too short for the real quiz prompt (Gemini timed out; the first run also showed a 503), and an NVIDIA reasoning model used its whole 2,000-token max_tokens budget thinking and returned nothing (outcome `empty` after 15 s). The spec was updated first (open questions 28 and 29, marked "(changed Nov 29 after live test)"): 15 s per provider and 30 s total, `max_tokens` 6,000 for a quiz and 1,500 for a grade, and the order became Gemini -> NVIDIA -> OpenRouter. The demo now prints a hint when an attempt is `timeout` or `empty`.
- Live model check (Nov 29): Kiro listed the models each free key can use (via the providers' `/models` endpoint, keys never printed) and timed the real quiz through the chain. `gemini-3.5-flash-lite` and `gemini-flash-lite-latest` returned a full AI quiz (3 mcq + what-if + explain) in 2.2-2.7 s, and grading worked. `gemini-3.5-flash`, `nemotron-3.5-lightning`, `nemotron-3.5-super` and `mistral-large-4` all timed out at 15 s, and `gemma-3-12b-it` gave a 404 on NVIDIA. Result: `GEMINI_MODEL=gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-4-hydrogen`. NVIDIA stays as a slow backup, and the structural fallback covers the rest.

## Credit log
Start: 3,995 credits (Nov 26). Checkpoints: Nov 27 >= 3,300, Nov 29 >= 2,400, Dec 1 >= 1,400, Dec 3 >= 600.

| Date | Credits left | Tasks done | Model notes |
|---|---|---|---|
| Nov 26 | 3,944 (51 used) | 1 | Task 1 in a Vibe session |
| Nov 26 | 3,922 (78.5 used) | 2 | Orchestrated from one chat via sub-agents (architect -> user decisions -> builder -> reviewer). Task 2 cost about 27 credits, plus 12 for the review fixes |
| Nov 26 | 3,747 (253.4 used) | 3 | Task 3 cost about 139 credits: dependency safety check, spec, build, 2 review rounds and 2 fix rounds. Review rounds are the expensive part, but they caught a 22 s slowdown and wrong "correct" answers. Checkpoint Nov 27 (>= 3,300 left) is safe |
| Nov 29 | 3,603 (397 used) | 4 | Task 4 cost about 137 credits: package safety check, spec, build, review, fixes, focused re-review. Nov 29 checkpoint (>= 2,400 left) is safe |
