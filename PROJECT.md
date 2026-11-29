# PROJECT.md: Seance

> Agents: read this file first instead of scanning the repo. Humans: this is the one-page state of the project.
> Sections between the `seance:auto` markers are rewritten by `seance sync` (from Task 6). Edit everything else freely.

## What it is
Seance gives a project rules for AI agents and this self-updating PROJECT.md, then quizzes the developer on what the AI just built and brings missed concepts back with SM-2 spaced repetition. Kiroween 2026, Frankenstein category. Full plan: `PROJECT_BRIEF.md`.

## Features
| Feature | Command / surface | Status |
|---|---|---|
| Agent rules + PROJECT.md + hooks + tutor agent | `seance init` | planned |
| Auto-update PROJECT.md from git diff | `seance sync` (PostTaskExec hook) | planned |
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
| 5 | `seance init` | Sonnet 5.5 | next |
| 6 | `seance sync` | Opus 5.5 | planned |
| 7 | `seance quiz` / `seance review` | Sonnet 5.5 | planned |
| 8 | Hosted backend (Netlify Functions) | Sonnet 5.5 | planned |
| 9 | Web app | Sonnet 5.5 | planned |
| 10 | Deploy (Netlify power) + npm publish | Sonnet 5.5 | planned |
| 11 | MCP server + Seance power | Opus 5.5 | planned |
| 12 | Dogfood, docs, submission | Sonnet / Haiku | planned |

## Tech stack
TypeScript (ESM), Node >=22.12, npm workspaces, vitest + fast-check, zod, @babel/parser, commander + @inquirer/prompts, `openai` SDK (Gemini/NVIDIA/OpenRouter), @modelcontextprotocol/sdk, Vite + React + Tailwind + shadcn/ui, Netlify Functions. No database.

## Folder structure
```
.kiro/          steering/ agents/ hooks/ specs/ (settings/ from Task 11)
packages/core/  pure logic + tests (incl. AI schemas, prompts, response checks)
packages/ai/    AI provider chain, generateQuiz, gradeExplanation (network I/O)
packages/cli/   CLI commands (Task 5+)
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

<!-- seance:auto:start -->
_Auto section: filled by `seance sync` once Task 6 is done._
<!-- seance:auto:end -->
