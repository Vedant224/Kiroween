# Tasks: `seance sync` (Task 6)

Run `npm run test:core` after every core step and `npm run test:cli` after every cli step; both must pass before the next one. No new dependency (do not edit any `package.json` dependency list). Install only with `npx -y npm@11.21.3 install` if an install is needed at all. Core tests need no git and no disk; the cli integration tests use real `git` in `fs.mkdtemp` folders. Before step 1, check that D1-D3 in `requirements.md` are decided; if Vedant changed a default, update requirements and design first.

- [x] 1. State file schema (`core/seance-state.ts`)
  - Add `STATE_PATH`, `STATE_LIMITS`, `SnapshotValue`, `LastSync`, `PendingQuiz`, `SeanceState`, `SeanceStateSchema`, `emptyState`, `serializeState` (design "State file"). Reuse `QuizItemSchema` and the `Card` type; do not change `sm2.ts`.
  - Tests: E9; property P10.
  - _Requirements: 6.1, 6.4_

- [x] 2. Git output parsing (`core/git-parse.ts`)
  - Add `NumstatEntry`, `parseNumstatZ`, `parseNulPaths`.
  - Tests: E3; property P7.
  - _Requirements: 3.1_

- [x] 3. Change selection (`core/sync-changes.ts`)
  - Add `MAX_CHANGED_FILES`, `MAX_MAP_FILES`, `RawChange`, `ChangeKind`, `ChangedFile`, `isExcludedPath`, `mergeChangeLists`, `selectNewChanges`, `buildSnapshot`, `changeFingerprint`, `pickMapFiles` (design "Change selection").
  - Tests: E4, E5; `isExcludedPath` for `PROJECT.md`, `.seance`, `.seance/state.json`, `a\nb`, `a\uFFFDb` (true) and `docs/PROJECT.md`, `.seancex/a` (false); properties P8, P9.
  - _Requirements: 3.3, 3.4, 3.5, 3.6, 4.1, 4.3_

- [x] 4. Auto section merge (`core/markers.ts`)
  - Add `AutoMerge` and `mergeAutoSections` on top of `findBlock`; leave the existing functions unchanged.
  - Tests: E1, E2; properties P1, P2, P3.
  - _Requirements: 5.4, 5.6, 5.7_

- [x] 5. Auto section text (`core/sync-render.ts`)
  - Add `MAX_TABLE_ROWS`, `MAX_CHANGELOG`, `MAX_ENTRY_CHARS`, `ENTRY_PATTERN`, `SyncSummary`, `cleanInline`, `formatChangelogEntry`, `parseChangelog`, `renderAutoBody` (design "Auto section text").
  - Tests: E6, E7, E8; a body over 20 files has 20 rows and the `And {r} more files.` line; an entry with three 200-character paths is cut to 300 code points ending in `...`; properties P4, P5, P6.
  - _Requirements: 5.1, 5.2, 5.3, 5.5_

- [x] 6. Core exports
  - Export every new name from `packages/core/src/index.ts` (named exports, grouped like the existing ones, header comment mentions Task 6). Run `npm run typecheck`.
  - _Requirements: 8.1_

- [x] 7. Git runner (`cli/src/git.ts`)
  - Add `GitResult`, `GitRunner`, `createGitRunner` (design "Git runner"): `execFile` with the argument array, `-c core.fsmonitor=false` first, 10 s timeout, 1 MB `maxBuffer`, `windowsHide`, `GIT_OPTIONAL_LOCKS=0`; never throws.
  - Tests (`git.test.ts`, no real git needed): `gitPath: process.execPath` and `prefixArgs: [<temp fake-git .mjs>]` (the script acts on its argv; check it receives `-c core.fsmonitor=false` first) printing `ok` -> `{ ok: true }`; exit 1 -> `failed`; a missing program -> `not-found`; more than 1 MB of output -> `too-large`. Timeout: `timeoutMs: 200` with a Node script that sleeps 5 s -> `timeout`.
  - _Requirements: 2.1, 2.4_

- [x] 8. `runSync`: repo checks and change collection (`cli/src/commands/sync.ts`)
  - Steps 1-6 of design "CLI flow": `--dir` check, work-tree and HEAD checks, state read (invalid -> unusable), base choice with `cat-file`, change lists, `lstat` + `hash-object` batches of 50, uncommitted check, `selectNewChanges`, the "nothing new" exit. Every skip prints its line of design "Output" and returns 0.
  - Only commit hashes matching the hash pattern and paths from git output go into git arguments, paths after `--`.
  - _Requirements: 1.1, 1.3, 1.4, 2.1-2.4, 3.1-3.7, 6.3_

- [x] 9. `runSync`: map, quiz, writes and output
  - Steps 7-13: map reads through `readExisting` (100 KB per file and in total), `buildStructureMap`, `generateStructuralQuestions` with the fingerprint seed, `exportsByPath`, local date/time from `deps.now()`, `PROJECT.md` read (1 MB) and merge, `--dry-run`, `writeAtomic` for `PROJECT.md` then the state file, schema check of the new state, summary lines (at most 6), exit codes.
  - Do not add new write helpers; reuse `init-fs.ts` as it is.
  - _Requirements: 1.2, 1.5, 4.2-4.6, 5.1, 5.7, 5.8, 6.2, 6.4, 7.1-7.3_

- [x] 10. Wire the command (`cli/src/index.ts`)
  - Register `sync` with `--dir` and `--dry-run` (design "CLI flow" last paragraph); update the header comment. Check `node packages/cli/dist/index.js sync --help` after a build.
  - _Requirements: 1.1, 8.2_

- [x] 11. Integration tests (`cli/src/commands/sync.test.ts`)
  - I1-I11 of the design on temp git repos (real `git` through `execFile`, no shell, test env with an empty global config). Skip the suite when `git --version` fails. Clean up temp folders in `afterEach`.
  - _Requirements: 3.1-3.7, 4.5, 4.6, 5.4, 5.7, 6.2, 6.3, 7.1, 7.2_

- [ ] 12. Hook check, docs and commit
  - Automated: build, run `seance init --yes --dir <tmp>` then `git init`, a commit, and `seance sync --dir <tmp>` twice; the second prints `no new changes since the last sync`.
  - Automated part run (builder, Nov 30): passed in a scratch repo. After a clean commit the first sync prints `no new changes` (open question 18); after edits it prints 3 lines and saves 5 questions; the next run prints `no new changes` and leaves `PROJECT.md` and `state.json` identical. The scratch folder could not be deleted by the builder (shell rule blocks recursive delete); see the report.
  - Manual (Vedant, in Kiro IDE): in a test project made by `seance init`, run one spec task and check that the `Seance sync` hook runs, `PROJECT.md` gets a `## Latest change` section and `.seance/state.json` a pending quiz, and the task itself is not affected. Record the result here.
  - Update `PROJECT.md` (Task 6 status, feature row, key decisions: D1-D3 as decided, the snapshot rule, exit codes) and `docs/KIRO_USAGE.md`. Commit as `Task 6: seance sync` after all tests pass, then `git push origin main`.
  - _Requirements: 1.4, 7.1_

- [x] 13. Review fixes (changed after review; requirements and design were updated first)
  - [x] 13.1 B1: find git as an absolute path. `findGit` in `cli/src/git.ts` walks `PATH`, skips empty and relative entries on every platform, looks only for `git.exe` on win32; `createGitRunner` resolves it once and passes the absolute path to `execFile`; not found gives `not-found`. Tests in `git.test.ts`: `findGit` (relative entry skipped, first absolute match wins, none found, win32 `.exe` only) and a planted `git.exe` / `git` copy of `process.execPath` in the cwd that is not run (marker file through `NODE_OPTIONS=--require`, with a control that the marker works). _Req 2.1, 2.4, 2.5_
  - [x] 13.2 S1: the first sync on a clean tree records a baseline (`lastSync = { at, commit: HEAD, files: {} }`, state file only, one line). Test I12: commit, sync (anchor, `PROJECT.md` unchanged), second sync writes nothing, commit another file, sync reports it; also `--dry-run`, an invalid state, no commit, a failing write. Open question 18 closed. _Req 3.6, 6.2_
  - [x] 13.3 S2: paths over `STATE_LIMITS.maxPathChars` are excluded and counted as `omitted` (`isExcludedPath`, `mergeChangeLists`). Example test and P9 generator with long paths. _Req 3.3_
  - [x] 13.4 S3: no code. Open question 14 says git filters (and LFS) still run and sync must not be run in an untrusted prepared folder; req 2.1 no longer claims the flags make a hostile repo safe.
  - [x] 13.5 S4: new tests I13 (target folder below the repo root), I14 (`changed during sync` for `PROJECT.md` and for the state file), I15 (`PROJECT.md not found`), I16 (failing state write, exit 1), I17 (marker files: `core.fsmonitor`, `diff.external`, textconv not run, with controls). _Req 1.x, 2.3, 5.7, 5.8, 7.2_
  - [x] 13.6 Nits: `buildStructureMap` in try/catch (zero questions, req 4.7, test I18 through `SyncDeps.buildMap`); one `GIT_HASH` pattern; `saveState` takes a `SaveInput` object and `RawChange` / `ReadResult` replace the `ReturnType<...>` types; comment on `Stop`; final newline in `core/src/index.ts` and `core/src/markers.ts`.
  - [x] 13.7 Known limits added to requirements open questions 25-28 (no `.gitignore`, cap before the snapshot filter, strict `lastSync`, long paths).
  - [x] 13.8 `npm test` and `npm run typecheck` pass.

- [x] 14. Decision log check (added Dec 1: decision log)
  - Work from `.kiro/specs/seance-quiz/tasks.md`, section "Task 13: decision log" (one list for the whole feature). Requirements here: 9.1-9.7; design "Decision log check".
