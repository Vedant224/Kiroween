# Tasks: `seance init` (Task 5)

Run `npm run test:core` after every core step and `npm run test:cli` after every cli step; both must pass before the next one. Install only with `npx -y npm@11.21.3 install` (npm 12.2.3 crashes in this repo). The only new dependencies are `commander` 15.1.0 and `@inquirer/prompts` 8.7.5 in `packages/cli` (approved). No test needs a TTY, the network or a real home folder: prompts are scripted through `Prompter`, files live in `fs.mkdtemp` folders.

- [x] 1. Scaffold `packages/cli`
  - [x] 1.1 Package and config
    - Create `packages/cli/package.json` as `@seance/cli` 0.0.0: `type: module`, `bin: { "seance": "./dist/index.js" }`, `engines.node: ">=22.13.0"`, `scripts.build: "tsc -p tsconfig.json"`, dependencies `@seance/core` `0.0.0`, `commander` `15.1.0`, `@inquirer/prompts` `8.7.5` (exact). Add `tsconfig.json` and `tsconfig.check.json` modelled on `packages/ai`.
    - Root `package.json`: add `"test:cli": "npm run build -w @seance/core && vitest run packages/cli"`; extend `typecheck` with `&& tsc -p packages/cli/tsconfig.check.json` (after the core build). `npm test` already builds core first and runs every package; check that it picks up `packages/cli`.
    - _Requirements: 10.1, 10.4_
  - [x] 1.2 Install and supply-chain check
    - `npx -y npm@11.21.3 install` from the root; commit nothing yet.
    - For every package the lockfile added, check its publish date (`npm view <name>@<version> time --json`). If any is under 7 days old at install time, pin an older version with a root `overrides` entry and re-install. (On Nov 29 the `@inquirer/*` 8.7.5 subpackages were about 7.5 days old, so no override is expected.) Record the outcome in the task 12 notes.
    - Run `npm audit`; no high or critical finding may remain.
    - Check the `commander` and `@inquirer/prompts` APIs against the installed typings (option parsing, `select`, `input`, the cancel error class), not from memory.
    - _Requirements: 10.1, 10.2_

- [x] 2. Markers (`core/markers.ts`)
  - [x] 2.1 Move `AUTO_START`, `AUTO_END` and `hasAutoSection` from `index.ts` into `markers.ts` with unchanged behaviour; `index.ts` re-exports them. Add `RULES_START`, `RULES_END`, `BlockState`, `findBlock`, `replaceBlockBody`, `appendBlock` (design "Write planning").
    - Tests: the Task 1 tests in `index.test.ts` pass unchanged; E6.
    - _Requirements: 6.2, 6.6, 6.7, 6.9, 10.3_
  - [x] 2.2 Property P5: `appendBlock` keeps the text as a prefix and yields an `ok` block with that body; `replaceBlockBody` leaves text outside the body unchanged and is idempotent.
    - _Requirements: 6.2, 6.6, 6.7_

- [x] 3. Hashing and write decision (`core/write-plan.ts`)
  - [x] 3.1 Create `seance-config.ts` with only `ManifestRecord`, `Manifest`, `ManifestSchema` and `TEMPLATE_VERSION` (the rest comes in task 6). In `write-plan.ts` add `normaliseForHash`, `contentHash` (uses the existing `fnv1a32`, which stays internal), `FileAction`, `Existing`, `decideFileWrite`.
    - Tests: E5; `ManifestSchema` accepts a valid manifest and rejects a bad hash prefix and 51 records.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.7_
  - [x] 3.2 Property P6: `contentHash` ignores CRLF vs LF and a leading BOM; `normaliseForHash` is idempotent.
    - _Requirements: 5.7_

- [x] 4. Checklist (`core/init-checklist.ts`)
  - [x] 4.1 Add `CHECKLIST_IDS`, `ChecklistId`, `AnswerSource`, `Answer`, `InitAnswers`, `Suggestion`, `ChecklistItem`, `CHECKLIST` (design table: questions, kinds, max lengths, choices, suggestions with reasons, decide-later flags, defaults), `evaluateChecklist`, `cleanAnswerText`, `InitAnswersSchema`.
    - Tests: E1, E2; `InitAnswersSchema` rejects a control character, `<!--`, an over-long text and an unknown choice value, and accepts any framework text up to 60 characters.
    - _Requirements: 2.3, 2.4, 3.1, 3.2_
  - [x] 4.2 Property P1: `percent` is an integer in [0, 100], `complete === (percent >= 90) === (missingRequired.length === 0)`, answering one more item never lowers `percent`.
    - _Requirements: 2.4_
  - [x] 4.3 Property P2: `cleanAnswerText` output has no control character, no `<!--` or `-->`, at most `maxLength` code points, no outer space, and is idempotent.
    - _Requirements: 3.1_

- [x] 5. Project detection (`core/init-detect.ts`)
  - [x] 5.1 Add `FolderSnapshot`, `Detected`, `detectProject` (design table "Detect" column).
    - Tests: E3; a `package.json` that is a JSON array or `null` gives only the folder name.
    - _Requirements: 2.7_
  - [x] 5.2 Property P11: `detectProject` never throws on any `packageJson` string and `rootNames`, is deterministic, and returns only allowed choice values.
    - _Requirements: 2.7_

- [x] 6. Config schema (`core/seance-config.ts`)
  - Add `Target`, `InitSettings`, `SeanceConfig`, `SeanceConfigSchema` (unknown top-level keys kept, `passMark` default `DEFAULT_PASS_MARK`, allow list max 200 names of at most 214 characters).
  - Tests: a valid config round-trips with an unknown key kept; rejects `schemaVersion: 2`, an unknown target, gate `maybe`, a non-array allow list, 201 allow entries; the first zod issue path is available for the 3.5 message.
  - _Requirements: 3.3, 3.4, 3.5_

- [x] 7. Dependency guard (`core/dependency-guard.ts`)
  - [x] 7.1 Add `GuardVerdict`, `classifyShellCommand`, `guardMessage` (design algorithm) and `DEPENDENCY_GUARD_SCRIPT` (plain Node ESM, only `node:` imports, stdin cap 100 KB and 3 s, reads `tool_input.command` and `toolArgs.command`, allow list from `.seance/config.json` capped at 256 KB, fail open, never exit 1).
    - Tests: E4 table on `classifyShellCommand` and on the real script (spawned with `node` in a temp folder); the E4 script-only cases.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_
  - [x] 7.2 Property P9: `classifyShellCommand` never throws (also on 10 000-character strings); on `arbCommand` it blocks iff a segment installs a name not in `allow`, with the expected names in first-seen order and no duplicates; allowing every name gives `allow`.
    - _Requirements: 7.3, 7.4, 7.7, 7.8_
  - [x] 7.3 Property P10 (`numRuns` 30): the real script and `classifyShellCommand` agree on exit code and stderr for `arbCommand` with a random allow list.
    - _Requirements: 7.2, 7.3, 7.4_

- [x] 8. Templates (`core/init-templates.ts`)
  - [x] 8.1 Add `RenderedUnit` and `renderInitFiles` (design "Generated files": three steering files, two hook files, guard script, tutor agent, AGENTS.md block, PROJECT.md, config content per "Config content"). JSON only via `JSON.stringify(value, null, 2) + "\n"`; `{pin}` and `{audit}` from the package manager table; undecided items listed as "Not decided yet".
    - Tests: E8; one `toMatchSnapshot` of the units for a fixed answer set; `kiro` only gives no AGENTS.md unit, `agents-md` only gives no `.kiro/` units; each PM gives its own pin and audit commands; `experienced` and `beginner` wording of `seance-learning.md`.
    - _Requirements: 2.6, 3.3, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 8.1, 8.2, 8.3_
  - [x] 8.2 Property P3: rendering is deterministic, paths match the targets, `\n` only with a final newline, JSON units parse, steering at most 60 lines in total and the block body at most 50.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_
  - [x] 8.3 Property P4: exactly one marker pair in PROJECT.md and in the new AGENTS.md; answers cannot add a front-matter line or a heading.
    - _Requirements: 4.9, 6.1, 6.5_

- [x] 9. Plan (`planInit` in `core/write-plan.ts`)
  - [x] 9.1 Add `PlanAction`, `PlannedWrite`, `InitPlan`, `planInit` (design "planInit": file, block, create-only and data units, manifest per 5.10 as the last write). Re-export every public name of tasks 2-9 from `index.ts` (named only). Run `npm run typecheck` and `npm run build -w @seance/core`.
    - Tests: AGENTS.md missing / without markers / with one block / with a broken pair / `other`; PROJECT.md missing / without markers / ok / broken; manifest keeps the record of a `skip-edited` file and drops the one of a `skip-foreign` path; a manifest identical to the existing one is `unchanged`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.10, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 10.3_
  - [x] 9.2 Property P7: `create` only on absent paths, `update` only where the existing hash matches the record, `append-*` results start with the existing text, nothing written to an `other` path, `skip-*` writes carry no content.
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 6.2, 6.6, 6.7, 6.8_
  - [x] 9.3 Property P8: applying plan 1 and planning again with the same input gives only `unchanged` and `skip-*` actions and no content change.
    - _Requirements: 5.8_

- [x] 10. CLI (`packages/cli/src/`)
  - [x] 10.1 `prompter.ts`: `Choice`, `Prompter`, `PromptCancelled`, `createInquirerPrompter` (maps inquirer's cancel error to `PromptCancelled`; no other logic).
    - _Requirements: 1.7, 9.1_
  - [x] 10.2 `commands/init.ts`: `InitOptions`, `InitDeps`, `runInit` (design "CLI flow"): option checks, TTY check, snapshot read with size caps and `lstat`, config and manifest validation, flags / `--yes` / questions with "I don't know, suggest options" and the second round, cleaning and `InitAnswersSchema`, `--dry-run`, temp-file-and-rename writes with the manifest last, partial manifest on a write error, summary with tips. Returns the exit code and never calls `process.exit`; runs no child process.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.5, 2.6, 3.4, 3.5, 3.6, 5.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_
  - [x] 10.3 `index.ts`: commander program with `init` and its options, wired to `runInit` with `process.cwd()`, the inquirer prompter, `process.stdin.isTTY === true`, `console.log` and the version from `package.json`; sets `process.exitCode`. Starts with `#!/usr/bin/env node`.
    - _Requirements: 1.1, 10.4_
  - [x] 10.4 Temp-dir tests (`commands/init.test.ts`): every E7 case, including the 11-file snapshot, byte-identical second run, edited-file skip, existing AGENTS.md and PROJECT.md, `--yes` with percent 45, no TTY, `--dry-run`, invalid config, cancel at question 3, `--gate maybe` and the write failure. Plus: a flag answer skips its question; `--targets kiro,foo` exits 1; a 2 MB `package.json` is treated as absent; an invalid manifest gives a warning and skips every existing managed file.
    - _Requirements: 1.2, 1.4, 1.5, 1.6, 2.5, 3.5, 3.6, 5.4, 5.5, 5.8, 5.9, 6.2, 6.4, 6.6, 9.1, 9.3, 9.5_

- [x] 11. Manual check in Kiro. **IDE check passed (Vedant, Nov 29):** in a test folder the steering files, both hooks and the `seance-tutor` agent load in Kiro IDE, and the guard blocks a real agent install. The automated part is done (Nov 29, scratch folder under the OS temp dir, deleted afterwards): `init --yes` created 11 files, the second run reported all 11 `unchanged`; the guard script, piped `npm install left-pad`, exited 2 with the guard message and exited 0 for `npm install`; `--help`, `init --help` and `--version` work.
  - [x] 11.1 Automated: build, `init --yes` twice, guard exit codes, `--help`.
  - [x] 11.2 IDE (user; passed Nov 29: steering, hooks with `timeout` and `seance-tutor` load, guard blocks): `npm run build -w @seance/core && npm run build -w @seance/cli`, then `node packages/cli/dist/index.js init --dir <scratch folder outside the repo>` interactively, once with "I don't know, suggest options" on every item that offers it. Open the scratch folder in Kiro IDE: both hooks appear in the hooks panel and `timeout` on the hook is accepted (open question 19); `seance-tutor` loads without an error about `@seance` (open question 17; if it fails, drop `@seance`, re-run, and record it in open question 17); the guard blocks a real agent `npm install left-pad` with the guard message and lets `npm install` run. Run `seance init` again and confirm every line is `unchanged`. Delete the scratch folder afterwards.
  - _Requirements: 4.7, 4.8, 7.3, 7.4, 8.1, 8.2, 5.8_

- [x] 12. Checkpoint and docs (no commit; the orchestrator commits after review)
  - `npm test`, `npm run typecheck` and `npm audit` all pass.
  - Update `PROJECT.md`: Task 5 -> done with date, Task 6 -> next; feature row `seance init` -> done; folder structure line for `packages/cli/` (CLI commands, `init` so far); key decisions: hash manifest and skip-on-edit with no `--force`, checklist 90% = all required items, dependency guard fails open and only checks named installs, generated hooks put `timeout` on the hook, and the outcome of task 1.2 (overrides or none) and task 11.
  - Add a `### Task 5` entry to the `docs/KIRO_USAGE.md` task log (spec, PBT findings, the P10 differential test, spec gaps found, the manual Kiro check).
  - _Requirements: all_

- [x] 13. Review fixes (Task 5 review, Nov 29). Spec first (requirements 1.3, 1.8, 2.7, 3.6, 5.5, 5.9, 5.11, 7.7-7.11, 9.2-9.6 and open questions 16, 37, 39, 41-47; design guard steps, E4, E7, CLI flow), then code and tests.
  - [x] 13.1 B1: strict UTF-8 reads (`init-fs.ts`). Test: Latin-1 `AGENTS.md` and `PROJECT.md` stay byte-identical and `skipped (not Seance's)`.
  - [x] 13.2 S1: `realpath` root, `lstat` of every parent folder in read and write. Test: symlinked/junction `.kiro`, a file at `.kiro/agents`, direct `writeAtomic` test.
  - [x] 13.3 S2: guard rewrite in `classifyShellCommand` and `DEPENDENCY_GUARD_SCRIPT`; E4 rows; generator extended (P9, P10).
  - [x] 13.4 S3: per-manager value flags. E4 rows.
  - [x] 13.5 S4, N5, N6: `writeAtomic` cleans up, re-checks parents and target, partial manifest through the same function; `InitDeps.fs` seam. Tests: failing `writeFile`, changed target, partial manifest keeps the earlier record.
  - [x] 13.6 S5: `--yes` ignores the detected description; `detected:` line and tip. Tests: E7 percent, description never in a generated file.
  - [x] 13.7 N1 `.vitest/` in `.gitignore`; N2 extra CLI tests; N3, N4 spec text; N8 `init.ts` readability (`askText`, `askChoice`, plain answer build, typed detected helper; file helpers in `init-fs.ts`, question logic in `init-questions.ts`, `init.ts` is 330 lines); N9 duplicate bullets removed.
  - [x] 13.8 `npm test`, `npm run typecheck`, `npm audit`; mutation check of B1, S1, S2, S3, S4; docs (`PROJECT.md`, `docs/KIRO_USAGE.md`).

- [x] 14. Re-review fixes (Task 5 re-review, Nov 29). Spec first, marked "(changed after re-review)": requirements 1.8, 7.7, 7.7a, 7.8, 7.10, 7.11 and open questions 16, 42, 43, 44, 45, 48; design guard steps 1, 2, 3, 4, 5, 6, E4 rows, P9 generator, E7.
  - [x] 14.1 Blocker: line continuations (`\<LF>`, `\<CRLF>`, backtick+`<LF>`, backtick+`<CRLF>`) in `splitSegments`, function and script. Two readings (posix, powershell), blocked when either blocks (open question 48). E4 rows; `arbCommand` generates continuations (P9, P10).
  - [x] 14.2 S1: escapes in both readings (`\"`, `\'`, `\;`, `\\`, double-quote escapes, backtick escapes). E4 rows. Not handled and listed: `n\pm` (open question 16).
  - [x] 14.3 S2: wrappers `nice`, `timeout`, `stdbuf`, `ionice` (table `RUNNERS`); `yarn workspaces foreach ... add`. `xargs`, `<pm> exec`, `pnpm recursive` listed as not checked.
  - [x] 14.4 Nits: npm `--fetch-*` value flags, `~/x` and `~\x` local, "edit both" comment, root-symlink test, `skipUnlessLinksWork` in `init-fs.test.ts`, `describeDetected` reasons (flag, stored, none), `menuDefault` as `if`, `readManifest` split, `takesNextToken` and `&` comments.
  - [x] 14.5 `npm test`, `npm run typecheck`, `npm audit`; mutation check of continuation and escape handling; docs.

- [x] 15. Guard follow-up (decided by Vedant Nov 29 after re-review). Spec first: requirements 7.4, 7.12, 16 and open question 49; design step 3 install-verb table, E4 rows, P9 generator.
  - [x] 15.1 `classifyShellCommand` and `DEPENDENCY_GUARD_SCRIPT`: npm `link`/`ln`, `install-test`/`it`, `install-ci-test`/`cit` with the abbreviations npm 11.0.0 resolves (helper `prefixes`); pnpm `recursive`/`multi`/`m` skipped before the sub-command.
  - [x] 15.2 E4 rows (47, blocked and bare-allowed, also through the real script); `arbCommand` generates the new verbs (P9, P10); CLI `init` snapshot updated (only the script text and its hash changed).
  - [x] 15.3 "Not checked" list updated in `PROJECT.md` and open question 16; `npm test`, `npm run typecheck`, `npm audit`; mutation check (removed the `link` verbs: 9 tests failed, file restored, hash identical).

- [x] 16. Final review fixes (Task 5 final review, Nov 29). Spec first, marked "(changed after final review)": requirements 7.7b, open questions 16 and 50; design guard step 1 table, E4 rows, P9 generator.
  - [x] 16.1 Should-fix: `#` comments in both readings and PowerShell `<# ... #>` (exact on 5.1, word start only), in `classifyShellCommand` and `DEPENDENCY_GUARD_SCRIPT`. E4 rows (repro, `npm install # comment`, `zod#x`, CRLF after a comment, ...).
  - [x] 16.2 Should-fix: bash `$'...'` strings in the posix reading (`\'` and `\\` only); E4 rows. Other ANSI-C escapes listed as not checked.
  - [x] 16.3 Nit: a lone `\r` is a line break in the PowerShell reading, so no `\r` reaches a name; E4 rows.
  - [x] 16.4 Nit: "Not checked" list in open question 16 and `PROJECT.md`. `arbCommand` generates `$'npm'`, `zod#x` and trailing comments (P9, P10).
  - [x] 16.5 `npm test`, `npm run typecheck`, `npm audit`; mutation check (comment handling removed); docs. Not committed (the user commits).

- [x] 17. Decision log (added Dec 1: decision log)
  - Work from `.kiro/specs/seance-quiz/tasks.md`, section "Task 13: decision log" (one list for the whole feature). Requirements here: 11.1-11.10; design "Decision log".
