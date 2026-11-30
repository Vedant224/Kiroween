# PROJECT.md: Seance

> Agents: read this file first instead of scanning the repo. Humans: this is the one-page state of the project.
> Sections between the `seance:auto` markers are rewritten by `seance sync` (from Task 6). Edit everything else freely.

## What it is
Seance gives a project rules for AI agents and this self-updating PROJECT.md, then quizzes the developer on what the AI just built and brings missed concepts back with SM-2 spaced repetition. Kiroween 2026, Frankenstein category. Full plan: `PROJECT_BRIEF.md`.

## Features
| Feature | Command / surface | Status |
|---|---|---|
| Agent rules + PROJECT.md + hooks + tutor agent | `seance init` | done |
| Auto-update PROJECT.md from git diff | `seance sync` (PostTaskExec hook) | done (IDE hook check pending) |
| Quiz on the latest change | `seance quiz` | planned |
| SM-2 review of missed concepts | `seance review` | planned |
| MCP server for Kiro | `seance mcp` | planned |
| Web app + hosted API | Netlify | planned |

## Tasks
| # | Task | Model | Status |
|---|---|---|---|
| 1 | Repo foundation and Kiro setup | Sonnet 5.5 | done (Nov 26) |
| 2 | Review engine (SM-2, gate, scoring) | Opus spec / Sonnet code | done (Nov 26) |
| 3 | Structure map + structural questions | Sonnet 5.5 | done (Nov 26) |
| 4 | AI provider chain | Opus 5.5 | done (Nov 29) |
| 5 | `seance init` | Sonnet 5.5 | done (Nov 29; IDE check passed) |
| 6 | `seance sync` | Opus 5.5 | done (Nov 29); IDE hook check pending (user) |
| 7 | `seance quiz` / `seance review` | Sonnet 5.5 | next |
| 8 | Hosted backend (Netlify Functions) | Sonnet 5.5 | planned |
| 9 | Web app | Sonnet 5.5 | planned |
| 10 | Deploy (Netlify power) + npm publish | Sonnet 5.5 | planned |
| 11 | MCP server + Seance power | Opus 5.5 | planned |
| 12 | Dogfood, docs, submission | Sonnet / Haiku | planned |

## Tech stack
TypeScript (ESM), Node >=22.13, npm workspaces, vitest + fast-check, zod, @babel/parser, commander + @inquirer/prompts, `openai` SDK (Gemini/NVIDIA/OpenRouter), @modelcontextprotocol/sdk, Vite + React + Tailwind + shadcn/ui, Netlify Functions. No database.

## Folder structure
```
.kiro/          steering/ agents/ hooks/ specs/ (settings/ from Task 11)
packages/core/  pure logic + tests (incl. AI schemas, prompts, response checks)
packages/ai/    AI provider chain, generateQuiz, gradeExplanation (network I/O)
packages/cli/   CLI commands: `init`, `sync` (commander + inquirer, git via execFile); quiz/review/mcp come in Tasks 7, 11
packages/power/ Kiro power (Task 11)
apps/web/       web app + netlify/functions (Task 8+)
scripts/        hook helpers (log-usage.mjs)
docs/           KIRO_USAGE.md, usage-log.md
```

## Key decisions
- No database: state lives in `.seance/state.json` (CLI) and localStorage (web).
- "Ask until 90% sure" is a measurable completeness checklist in `init`, not an LLM's self-reported confidence.
- AI output is never trusted: zod validation, then fallback to deterministic questions from the AST.
- Dependencies are pinned and at least 7 days old; transitive exceptions are pinned with `overrides` in the root `package.json`.
- AI quiz rule (Task 4): a reply with 3 or 4 valid questions is topped up to 5 with structural questions; fewer than 3 valid questions moves to the next provider. With no AI at all, the quiz is the structural questions only.
- Grading rule (Task 4): the model only says which rubric key points an answer covers and we compute the score; a key point counts only if the model lists it and the answer passes the same half-of-key-terms test as the keyword grader, so the model cannot give credit for a key point the answer has no evidence for and the AI score is never above the keyword score. With no AI, a keyword match gives the grade, marked `rough`.
- AI quiz grounding (Task 4 review): `source.path` must be a parsed file's path; `refs` must appear in the prompt as whole identifiers; every backticked name in a prompt or choice must be a map name, path or import source; explain key points without key terms are dropped. Un-backticked prose is not verified.
- Model text is untrusted (Task 4 review): `feedback`, prompts, choices and `modelAnswer` come from the model. Task 9 renders them as plain text only, never HTML or Markdown.
- Only parsed JS/TS files of the map are sent to the AI as excerpts (max 24 KB); secrets inside source code are not scrubbed, so the README must say that code is sent.
- Use `npm test`, `npm run test:ai` and `npm run typecheck`: they build `@seance/core` first, because `@seance/ai` imports core's `dist`.
- Several models per provider (added Nov 29): `<NAME>_MODEL` may be a comma-separated list (max 5, trimmed, deduplicated, printable ASCII without spaces). The chain tries every model of Gemini, then NVIDIA, then OpenRouter, each pair once with its own budget; results and attempts carry `model` next to `servedBy`. Reason: free tiers rate-limit per model, and a 429 fails fast.
- Live-test changes (Nov 29, Task 4 follow-up): first real run showed Gemini needing more than 8 s for the real quiz prompt and an NVIDIA reasoning model spending its whole 2,000-token budget thinking (empty reply). Chain order is now Gemini -> NVIDIA -> OpenRouter; defaults are 15 s per target and 30 s total; `max_tokens` is 6,000 for a quiz and 1,500 for a grade (reasoning tokens count against it). These are the CLI defaults. The hosted API in Task 8 must set its own lower limits (`AI_PROVIDER_TIMEOUT_MS`, `AI_CHAIN_TIMEOUT_MS` or a custom `ChainConfig`) so the chain fits the Netlify function time limit. Details: `.kiro/specs/ai-chain/requirements.md` open questions 28 and 29.
- Task 8 reminder: the hosted API must validate an incoming `StructureMap` with a zod schema with caps (for example 50 files, 500 entries per list, 200 chars per name, `schemaVersion: 1`) before calling `generateStructuralQuestions`, which trusts its input. It must also validate an incoming `QuizItem` with `QuizItemSchema` before `gradeExplanation`, which trusts the rubric, and build its chain config with `readChainConfig`.
- npm 12.2.3 crashes on install in this repo; use `npx -y npm@11.21.3 install` until that's fixed.
- `seance init` re-run safety (Task 5): `.seance/manifest.json` holds an FNV-1a hash per written file and for the AGENTS.md rules block. A file whose current hash differs (edited) or that has no record (foreign) is skipped and listed, never overwritten; there is no `--force`. To get a new template, delete the file and re-run. The hash ignores CRLF vs LF and a leading BOM. `PROJECT.md` is create-only: `init` only appends missing markers, `seance sync` (Task 6) owns the auto section.
- Checklist "90%" (Task 5) means all 8 required items are answered (required items share 90 points, the 2 optional items 10), never a model's confidence. `--yes` asks nothing; without a terminal and without `--yes` the command exits 1. All questions are asked before any file is written, so Ctrl+C writes nothing (exit 130). Writes go through a temp file and rename, the manifest last; `runInit` starts no child process.
- `--yes` and the description (Task 5 review, decided by Vedant Nov 29): with `--yes` the description is never taken from `package.json` (it goes into always-on steering). It stays `undecided` unless `--description` is given, so the checklist is under 90 %; the summary prints a `detected:` line with everything that was guessed and a tip on how to set the description. Interactive runs still offer the detected description as the default answer. `projectName` is still detected.
- File safety in `init` (Task 5 review): files are read as strict UTF-8 (`TextDecoder` with `fatal`); a Latin-1 `AGENTS.md` or `PROJECT.md` is `skipped (not Seance's)` and never rewritten. The target root is resolved once with `realpath`; every parent folder of a managed path is `lstat`-checked on read and again in the write (a symlink, junction or non-folder makes the path foreign; a failed check at write time is a write error). Just before each rename the target is checked again: if it appeared or changed since it was read, the write is skipped as `skipped (changed during init)` and its manifest record is put back. A failed write removes its temp file; the partial manifest goes through the same checks and is never written over a symlink or non-regular manifest. Code is split into `commands/init.ts` (flow, options, output), `init-questions.ts` (answers, prompts) and `init-fs.ts` (reads, writes). Tests can make a write fail through `InitDeps.fs`.
- Dependency guard (Task 5, rules widened after review): `.kiro/seance/dependency-guard.mjs` is a PreToolUse hook that exits 2 with a message on stderr when a shell command installs a package that is not in `.seance/config.json` `dependencyGuard.allow`. It fails open (bad input, an error, or a payload over 100 KB exits 0, so padding a command skips it). It reads through `sudo`/`env` with their flags, `command time nohup exec builtin noglob !`, `nice`, `timeout`, `stdbuf`, `ionice` (changed after re-review), shell keywords (`if then do while ...`), `( ) { }`, `$( )`, backticks, `2>&1`-style redirections and `yarn global add` / `yarn workspace <name> add` / `yarn workspaces foreach ... add`. **Also blocked when they name a package (Vedant, Nov 29, open question 49):** `pnpm recursive|multi|m add x`, `npm link x` (`ln`), `npm install-test x` (`it`), `npm install-ci-test x` (`cit`), with every abbreviation npm 11.0.0 resolves to them; bare forms (`npm link`, `npm it`, `npm cit`) stay allowed, and `npm cit x` blocks although `npm ci` ignores names. Any non-registry spec (`zod@npm:evil`, `github:x/y`, `owner/repo`, a URL) is blocked even if the name is allowed; local paths (`./x`, `~/x`, `C:\x`, `file:`) are allowed. Value flags are per package manager (`--omit dev` is a lockfile install); the yarn and bun lists contain only the flags Vedant named, not checked against the tools. **Two readings (Task 5 re-review):** the command text may be bash or PowerShell, which disagree on `\`, backtick and line continuations, so the guard reads it twice (posix and powershell) and blocks when either reading blocks. That handles `\<LF>` and backtick-`<LF>` continuations and `\"`, `\'`, backtick-`"` escapes; the price is that a command harmless in one shell can be blocked (`git commit -m "a \" ; npm i x"`). A `\` before an ordinary letter is kept (Windows paths), so `n\pm i x` is not unescaped. **Not checked:** `npx`, `pnpm dlx`, `yarn dlx`, `bunx`, `corepack`, `bash -c`, `sh -c`, `cmd /c`, `powershell -c`, `pwsh -c`, `node -e`, `eval`, `xargs` (names come from stdin), `env -S`, `$( )` or backticks inside double quotes, `package.json` scripts, edits of `package.json` or the lockfile with the write tool, anything run through `yarn exec` / `pnpm exec` / `npm exec` / `yarn workspaces foreach ... exec`, other package-fetching sub-commands that are not install-like (`npm init x`, `npm create`, `pnpm create`, `bun create`, `bun x`), the camelCase `npm installTest x`, and `n\pm`-style backslashes inside a word. **Comments, `$'…'` and CR (final review, Nov 29, open question 50):** `#` at the start of a word is a comment up to the next LF or CR (both readings), PowerShell `<# … #>` is a comment at the start of a word (PowerShell reading only), bash `$'…'` honours `\'` and `\\` (posix reading only) and a lone CR is a line break in the PowerShell reading. **Also not checked:** the other `$'…'` escapes (`$'\x6e\x70\x6d' i x` is not recognised), `$"…"`, a `#` right after a redirection operator (`echo >#x ' …`: bash reads a comment, the guard a word), a bare CR in the posix reading, and `<# … #>` in the posix reading (`npm install <# note #>` is falsely blocked for the word `note`). `npm i zod#x` names `zod#x`. The same rules exist as `classifyShellCommand` in core, and a differential test (P10) runs the real script against it.
- Generated hooks put `timeout` on the hook (`hooks[].timeout`), as the Kiro hooks reference shows; this repo's own three hooks still have it inside `action`. The IDE accepts it (IDE check, Nov 29).
- Task 5 dependencies and install check (task 1.2): `commander` 15.1.0 and `@inquirer/prompts` 8.7.5 in `packages/cli`. No `overrides` were needed: the `@inquirer/*` subpackages were 7.6 days old at install. `npm audit`: 0 vulnerabilities. Ctrl+C in a prompt is recognised by `error.name === "ExitPromptError"` (no import of `@inquirer/core`). Use `npm run test:cli` for the CLI tests.
- Task 5 IDE check passed (Vedant, Nov 29): in a test folder Kiro IDE loads the generated steering, both hooks and the `seance-tutor` agent (with `@seance` before Task 11 adds that server), and the guard blocks a real agent install. The automated part (init twice in a scratch folder, guard exit codes, `--help`) passed earlier. Details: `.kiro/specs/seance-init/tasks.md` task 11.

- `seance sync` (Task 6, spec `.kiro/specs/seance-sync/`): no AI call in sync (decided Nov 29; the AI quiz is made at `seance quiz` time from the pending files, so only the changelog wording would differ, and the hook stays a few seconds, offline and free). Changes = working tree against the last synced commit plus untracked files, minus files whose `git hash-object` is the same as at the last sync (Vedant). The auto section is a "Latest change" table (up to 20 files with exports) plus the last 10 changelog lines (Vedant); older entries are read back from PROJECT.md, so history survives a fresh clone. The first sync on a clean tree only records a baseline in `.seance/state.json`. Exit 0 on every skip (no git, not a repo, git failure, no changes, missing/unmarked/non-UTF-8/over-1 MB PROJECT.md, invalid state file); exit 1 only for a bad `--dir` or a failed write. Caps: 200 paths, 50 map files, 10 git calls of 10 s each, 1 MB git output.
- Git is run through `execFile` with an absolute path found by walking only absolute `PATH` entries (Task 6 review: on Windows a bare `execFile("git", { cwd })` ran a `git.exe` planted in the repo). Flags: `-c core.fsmonitor=false`, `GIT_OPTIONAL_LOCKS=0`, `--no-ext-diff`, `--no-textconv`, `hash-object --no-filters`. Clean/smudge filters and LFS still run during `git diff`, so sync is not safe in an untrusted prepared folder (known limit).
- `.seance/state.json` (Task 6): `schemaVersion: 1`, `lastSync`, `pendingQuiz` (structural `QuizItem`s + file paths, newest change only), `cards` (empty, for Task 7). Unknown keys survive at the top level, in `pendingQuiz` and in each card; `lastSync` is strict, so Task 7 must add fields elsewhere. Known limits: a repo without `.gitignore` lists `node_modules` as untracked (README must say to have one); the 200-path cap comes before the snapshot filter; a baseline in a repo with no commits misses a commit made before the next sync. Details: `.kiro/specs/seance-sync/requirements.md` open questions 25-31.
<!-- seance:auto:start -->
_Auto section: filled by `seance sync` once Task 6 is done._
<!-- seance:auto:end -->
