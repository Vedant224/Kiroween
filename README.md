# Seance

Seance quizzes you on the code your AI agent just built. It parses the changed files into a real structure map (imports, exports, functions, classes, calls) with a compiler's parser, asks questions grounded in that map, and brings the concepts you miss back with SM-2 spaced repetition. It also gives every project rules for AI agents and a PROJECT.md that updates itself after each task.

Built for Kiroween 2026 (Frankenstein category): a terminal tool, a compiler's parser, a 1987 flashcard algorithm (SM-2, from SuperMemo) and an AI agent, stitched together so AI can write your code without you losing track of it.

- Live demo: https://seance-kiroween.netlify.app
- npm: https://www.npmjs.com/package/seance-cli (`npm install --save-dev seance-cli`, then `npx seance init`)
- Video: https://youtu.be/9_Mx0pboNvA

**For judges, quick links:** [How Kiro was used (write-up)](docs/KIRO_USAGE.md) | [.kiro/ folder](.kiro/) ([specs](.kiro/specs/), [steering](.kiro/steering/), [hooks](.kiro/hooks/), [agents](.kiro/agents/)) | [Decision log](DECISIONS.md) | [Project state](PROJECT.md) | [Manual test plan](TEST_PLAN.md) | [License (MIT)](LICENSE)

## The problem

Beginners let AI agents write code they cannot explain, and the agents often skip good practice (unpinned packages, no tests, no notes on why a choice was made).

## Why a decision log: the in-between

Kiro specs cover the start of a project: requirements, design and tasks say what we plan to build. Nothing records what happens in between, while the project is actually being built: where the agent got stuck, which options it weighed, what it chose and why. Plans and reality drift apart.

| Stage | Covered by | Answers |
|---|---|---|
| Start | Kiro specs | What we plan to build |
| In between, across the whole project | `DECISIONS.md` and `PROJECT.md` (Seance) | What actually got built, and why |
| Later | `seance quiz` and `seance review` | Do you still remember and understand it? |

`DECISIONS.md` is a memory for humans first. The agent writes an entry after every task, even when it works on its own, and you read it later instead of replaying hours of chat. It works like comments in human-written code, but for the reasons behind the code.

It is a memory for AI too. A chat's memory lives in one session, one tool and one model. `DECISIONS.md` lives in git, so it survives a new session, a switch to a different model or IDE, a new teammate, and a long conversation that gets compressed or cluttered. The next agent reads it instead of every old chat.

Then Seance checks the human side: the quiz asks about the code and about these decisions, and spaced repetition brings back what you forgot, weeks or months later. You can also read a repo someone else wrote and take the quiz to check you understood it.

**Next:** split `DECISIONS.md` into sections per feature (and per later add-on), so each part of the project has its own history.

## What it does

**Quizzes on a real structure map (the core idea).** Seance parses JS/TS files with `@babel/parser` and builds a map of what the code contains. Every code question points to a real file (and to the function, when there is one), and the web app shows them. The decision question is about the latest `DECISIONS.md` entry, not the map. With no AI at all, the questions still come from the map.

**Spaced repetition.** Each missed question becomes an SM-2 card in `.seance/state.json` (CLI) or localStorage (web). `seance review` shows the cards that are due.

CLI commands (`seance <command> --help` lists the flags):

| Command | What it does |
|---|---|
| `seance init` | Asks a short checklist, then writes AI rules (Kiro steering and `AGENTS.md`), `PROJECT.md`, `DECISIONS.md`, two Kiro hooks, a dependency guard script, a `seance-tutor` agent and `.seance/config.json`. It never overwrites a file you edited. |
| `seance sync` | Updates the auto section of `PROJECT.md` (latest-change table and the last 10 changelog lines) from the git diff and saves a quiz on the changed files. A Kiro `PostTaskExec` hook runs it after each spec task. The generated hook runs `npx --no-install seance sync`, so install `seance-cli` in the project (`npm install --save-dev seance-cli`). |
| `seance quiz` | Prints the structure map summary, then asks 5 questions about the latest change. Misses become review cards. A strict gate below the pass mark exits 1. |
| `seance review` | Walks the cards that are due today (up to 20) and reschedules each one with SM-2. |
| `seance mcp` | An MCP server over stdio with five tools: `get_project_context`, `get_due_reviews`, `get_decisions`, `start_quiz`, `submit_answer`. |

**Decision log.** `init` adds a rule telling the agent to write an entry in `DECISIONS.md` after every task (what it built, where it got stuck, the options, what it chose and why). `seance sync` warns when a change has no new entry. When AI is available, `seance quiz` can replace one code question with "why was X chosen?" about the latest entry.

**Dependency guard.** The `PreToolUse` hook that `init` writes blocks an agent's `npm install <package>` unless the package is in `.seance/config.json`. It is a best-effort safety net, not a security wall (see `PROJECT.md`, "Key decisions", for what it does not check).

**Web app** (`apps/web`): Summon (paste one JS/TS file or load the demo project), Structure map (shown before the quiz), "The spirits ask..." (the quiz), Results (score, gate, which AI provider made the questions, and "Banish doubts" to retake with reshuffled choices), Review (SM-2 cards in localStorage) and Project (the demo PROJECT.md).

**Kiro power** (`packages/power`): the MCP server plus a `quiz-me` skill, so a Kiro chat can quiz you one question at a time. To get a quiz in Kiro chat, pick the `seance-tutor` agent in the agent selector before asking for a quiz: as a sub-agent it cannot continue a conversation. The power starts its server with `npx -y seance-cli@0.1.0 mcp`. You can also add `seance mcp` to `.kiro/settings/mcp.json` yourself (see `TEST_PLAN.md`, MCP-4).

**Quiz inside Kiro chat (one-time setup).** `seance init` creates the `seance-tutor` agent, but Kiro also needs Seance's MCP server, which gives the tutor its quiz tools. In your project folder (PowerShell):

```powershell
New-Item -ItemType Directory .kiro\settings -Force | Out-Null; Set-Content .kiro\settings\mcp.json '{"mcpServers":{"seance":{"command":"npx","args":["--no-install","seance","mcp"]}}}'
```

Reload the Kiro window, check that `seance` is connected in the MCP servers panel, then pick `seance-tutor` in the agent selector and ask "quiz me on the last change". You should see `@seance/start_quiz` tool calls. If the server cannot start, use `"command":"node"` with `"args":["<project>/node_modules/seance-cli/dist/index.js","mcp","--dir","<project>"]` (absolute paths).

## Run locally

Requires Node >= 22.13 and git.

```
git clone https://github.com/Vedant224/Kiroween.git
cd Kiroween
npx -y npm@11.21.3 install
npm test
npx -y netlify-cli@27.20.1 dev --filter @seance/web
```

Code you paste into the web app goes to this local API. If provider keys are set, the API sends excerpts of it to your AI providers (see Privacy).

Then open http://localhost:8888. The `dev` command builds the web app and serves it with the production headers, so there is no hot reload.

- Use `npx -y npm@11.21.3 install` instead of plain `npm install`: npm 12.2.3 crashes on install in this repo (`Cannot read properties of null (reading 'edgesOut')`).
- `npm test` also builds `packages/*/dist`, which the CLI commands below need.
- Optional AI: copy `.env.example` to `.env` and fill in a key and a model for at least one of Gemini, NVIDIA or OpenRouter. Start it from the root with `--filter @seance/web`. It should pass `.env` to the API functions, but this is not verified: the CLI lists the variable names it injected, and if the `GEMINI_`, `NVIDIA_` or `OPENROUTER_` names are missing, copy `.env` to `apps\web\.env` and restart. Without keys, every quiz falls back to questions from the code structure and every explain answer is graded by keywords.

### Use the CLI on your own project

Install it in your project (Node >= 22.13, inside a git repo):

```powershell
npm install --save-dev seance-cli
npx seance init
npx seance sync
npx seance quiz
npx seance review
```

To run it from a clone instead, use `node <path-to-clone>/packages/cli/dist/index.js <command>` after `npm test` has built it.

Your project needs a `.gitignore` that lists `node_modules`. Without one, `git` lists every file inside `node_modules` as untracked, and `sync` reads at most 1 MB of git output, so it can stop with a message instead of updating `PROJECT.md`.

The CLI does not read `.env` files. To let `seance quiz` use your own AI keys, set `GEMINI_API_KEY` and `GEMINI_MODEL` (and the NVIDIA or OpenRouter variables, see `.env.example`) in your shell. To use a deployed copy of the hosted API instead, set `SEANCE_API_URL` and set no provider keys. Since Dec 2 the CLI has a default API URL (`https://seance-kiroween.netlify.app`), so with no provider keys the hosted Yes/No question appears without `SEANCE_API_URL`; set `SEANCE_API_URL` to another address to use your own deployment, or to an empty value to turn the hosted API off.

## Privacy

Seance has no accounts and no database. State lives in `.seance/state.json` (CLI) and in your browser's localStorage (web).

**Web app.** Pasted code goes to the hosted API (`/api/structure`, `/api/quiz`, `/api/grade`). The API builds the structure map, then sends excerpts of your code to Gemini, NVIDIA or OpenRouter, in that order, when keys are set on the server. Your written answers go to `/api/grade` and on to the same providers. The app asks for your consent before it sends pasted code, with a checkbox to stop asking on that device. Cancel sends nothing. The demo project is sent without asking. Secrets inside your source code are not removed before sending, so do not paste code that contains keys. The API code logs one line per request (route, status, duration, which provider answered, error name) and never logs bodies, code, answers, keys, URLs or IPs. Netlify and the AI providers keep their own logs under their own policies.

**CLI.**
- `seance quiz --offline` and `seance review --offline` send nothing. `init`, `sync` and `mcp` make no network calls.
- With your own provider keys in the shell, `quiz` sends excerpts of the changed JS/TS files (up to 24 KB), your written answers and the latest `DECISIONS.md` entry to your providers. It prints a notice line first.
- With no provider keys, `quiz` offers the hosted Seance API by default (`https://seance-kiroween.netlify.app`, or the address in `SEANCE_API_URL`) and asks Yes or No once per run before sending code to it (Yes is preselected). Nothing is sent before you answer. `--offline` never asks and never sends, and `SEANCE_API_URL=` (empty) turns the hosted API off. No keeps everything local and asks questions from the code structure. Typed answers are sent for grading after a Yes. The API takes at most 100 KB per request, so larger changes are cut down.
- `seance review`: with your own keys and no `--offline`, it sends your explain answers to your providers. With the hosted API it asks "Send your answers to the Seance API (<host>) for grading?" only when an explain card is due.
- Agent notes in `DECISIONS.md` can contain secrets. That text is sent too, so read it first.

## Security choices

- Every AI reply and every API request body is checked with zod. Unknown keys are rejected, and error replies carry no zod text or stack traces.
- Request bodies are capped at 100 KB (counted while streaming), and AI replies are size-capped before parsing.
- Rate limits on the hosted API: Netlify per IP (quiz 6 per minute, grade 20 per minute) plus an in-memory counter per function instance (structure 60, quiz 20, grade 60 per 10 minutes).
- The AI cannot give credit the answer does not earn: the model only says which rubric key points an answer covers, and the score is computed from that. A keyword check must agree.
- Model, user and file text is shown as plain text in the web app and the terminal (control and bidi characters removed). A test fails if `apps/web/src` uses `dangerouslySetInnerHTML`, `innerHTML` or `href=`.
- The web app is served with a Content-Security-Policy (`default-src 'self'`, no inline scripts), `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy: no-referrer` (`apps/web/netlify.toml`).
- Dependencies are pinned to exact versions, the lockfile is committed, `npm audit` reports 0 vulnerabilities, and packages younger than 7 days are avoided. One exception is recorded in `PROJECT.md` (`cross-spawn` 7.1.2, needed because older versions have a critical Windows advisory).
- Git runs through `execFile` with an absolute path, because a plain `git` call on Windows can run a `git.exe` planted in the repo.

## How Kiro was used

Seance was built almost entirely with Kiro: 10 specs in `.kiro/specs/` (EARS requirements, design, tasks), three custom agents in `.kiro/agents/` (`architect`, `builder`, `reviewer`), three hooks in `.kiro/hooks/`, five steering files in `.kiro/steering/`, the property-based tests in the `*.test.ts` files (vitest + fast-check), and Seance's own MCP server and power. [`docs/KIRO_USAGE.md`](docs/KIRO_USAGE.md) has the details per feature and per task, including what went wrong. [`DECISIONS.md`](DECISIONS.md) is the decision log that Seance itself asks agents to keep.

## Repo layout

```
.kiro/          steering, agents, hooks, specs
packages/core/  pure logic and tests (SM-2, structure map, questions, schemas, guard)
packages/ai/    AI provider chain (network calls)
packages/cli/   the `seance` command (npm name: seance-cli)
packages/power/ Kiro power (plugin.json, mcp.json, quiz-me skill)
apps/web/       React app and Netlify Functions (netlify/functions, netlify/lib)
scripts/        small Node helpers
docs/           KIRO_USAGE.md, usage-log.md
```

## Tests

```
npm test            # builds core, ai and the CLI, then runs every test (1,628 pass, 3 skipped)
npm run typecheck
```

The 3 skipped tests check `.kiro/settings/mcp.json`, which agents may not create; they run once that file exists.

## License

MIT, see [LICENSE](LICENSE).
