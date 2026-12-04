# Seance

**Category:** Frankenstein

**Tagline:** A terminal tool, a compiler's parser, a 1987 flashcard algorithm, and an AI agent, stitched together so AI can write your code without you losing track of it.

- Repo: https://github.com/Vedant224/Kiroween
- Live demo: https://seance-kiroween.netlify.app
- Video: https://youtu.be/9_Mx0pboNvA
- npm: https://www.npmjs.com/package/seance-cli (`npx seance-cli init`)

## Inspiration

Beginners now let AI agents write most of their code. They ship it without being able to explain it, and the agents often skip good practice: unpinned packages, no tests, no record of why a choice was made. We wanted a tool that lets the agent keep writing and makes the developer keep understanding.

Kiro's specs plan what to build at the start. What was missing is the in-between: a record of what actually happened while the project was built, and why. Seance's `DECISIONS.md` is that record. The agent writes it as it works, a human reads it later, and a new session, model or IDE can pick it up when the chat context is gone or compressed. The quiz then checks that you still remember it, now and months later.

## What it does

Seance parses the files your AI just changed into a real structure map (imports, exports, functions, classes, calls). It then asks questions about that map and brings the concepts you miss back with SM-2 spaced repetition.

- `seance init` writes rules for AI agents (Kiro steering and `AGENTS.md`), a `PROJECT.md`, a `DECISIONS.md`, two Kiro hooks, a dependency guard that blocks unapproved `npm install`, and a `seance-tutor` agent.
- `seance sync` runs after each Kiro task and updates `PROJECT.md` from the git diff (the hook calls `npx --no-install seance sync`, so `seance-cli` must be installed in the project). It warns when the agent wrote no decision-log entry.
- `seance quiz` prints the structure map, then asks 5 questions. With AI, they include a "what if we change X?" question, an "explain it in your own words" question, and sometimes "why was X chosen?" from the latest decision. Without AI, the questions come from the map alone.
- `seance review` replays missed questions on an SM-2 schedule.
- `seance mcp` is an MCP server that brings the quiz into Kiro chat. Tested in Kiro IDE: the `seance-tutor` agent ran a 5-question quiz through `start_quiz` and `submit_answer` and answered "what decisions were made?" from `DECISIONS.md`.
- The web app does the same in a browser: paste a file or load the demo, see the map, take the quiz, see which AI provider wrote the questions.

## How we built it

Kiro wrote nearly all of it, under rules we set.

- **Specs:** 10 specs in `.kiro/specs/` (EARS requirements, design, tasks). Review findings that were spec gaps went into the spec first, then the code.
- **Custom agents:** `architect` (Opus, cannot write code), `builder` (Sonnet) and `reviewer` (Sonnet, read-only), run by an orchestrator chat. The reviewer found a planted `git.exe` that runs on Windows, a 22 s slowdown on 100 KB of code, and a correct answer hidden in an MCP question id.
- **Hooks:** test on save, usage log on every turn, commit after each task. In the product: `seance sync` on PostTaskExec and a PreToolUse dependency guard.
- **Steering:** four short always-on files and one manual budget file. A rule against packages younger than 7 days made Kiro pin older versions of vitest, Babel and Vite.
- **MCP and powers:** Seance's own MCP server (5 tools, stdio) and a Kiro power with a `quiz-me` skill.
- **Property-based testing:** vitest and fast-check cover SM-2, the gate, scoring, the structure map, question generation, the AI checks, the PROJECT.md merge and the MCP tools. 1,628 tests pass.

Details and credit costs: `docs/KIRO_USAGE.md`. The decision log of the project itself: `DECISIONS.md`.

## Challenges

- The dependency guard has no natural end: bash and PowerShell read quotes and line breaks differently. It took four review rounds and about 400 credits. We then limited reviews to two rounds per task.
- Free AI tiers are slow and rate-limited. A reasoning model spent its whole token budget thinking and returned nothing. The chain is now Gemini, NVIDIA, OpenRouter, then questions from the code structure, and every AI reply is checked with zod.
- AI grading must not hand out credit. The model only lists which key points an answer covers, and the code computes the score.
- npm 12.2.3 crashes on install in this repo, and the only `cross-spawn` versions without a critical Windows advisory were 2 days old when we added the MCP SDK. We broke our 7-day rule for that one package. Both are recorded in `PROJECT.md`.

## Accomplishments

- Every code question points to a real file (and the function, when there is one), the decision question points to `DECISIONS.md`, and the quiz still works with no AI key.
- The web app asks before it sends pasted code. The CLI prints a notice before it sends anything to your own AI keys, asks Yes or No before using the hosted API, and `--offline` sends nothing.
- The reviewer agent caught bugs that passing tests missed.
- Live and on npm: the web app runs on Netlify, and `seance-cli@0.1.0` installs with `npx seance-cli init`.

## What we learned

- Splitting architect, builder and reviewer finds more bugs than one agent doing all three.
- Property tests passed on the first run. Breaking the code on purpose showed whether they could fail.
- Most review findings in Task 3 were gaps in the spec, so each one went into the spec before the code changed.
- Always-on steering must stay short, because it is sent on every turn.
- Manual testing caught what automated testing could not. It found quiz answers shifted by one in Kiro chat, a 404 on every API route after deploy, and an `npm publish` that would have dropped the `seance` command, after more than 1,500 tests had passed.
- Never leave an agent alone for long. One unattended session looped for 3 hours on review findings, so reviews are now capped at two rounds per task.

## What's next

- Split `DECISIONS.md` into sections per feature and per add-on, so each part of the project has its own history.
- `seance quiz --all` to quiz a whole existing repo, for learning code someone else wrote.
- Write the MCP config automatically in `seance init`, and log every agent run, not only each task.
- Test with bootcamp students.

## Built with

TypeScript, Node.js, npm workspaces, @babel/parser, commander, @inquirer/prompts, zod, the `openai` SDK (Gemini, NVIDIA, OpenRouter), @modelcontextprotocol/sdk, React, Vite, Tailwind CSS, Netlify Functions, vitest, fast-check, and Kiro (specs, custom agents, hooks, steering, MCP, powers).
