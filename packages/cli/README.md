# seance-cli

The `seance` command. It quizzes you on the code your AI agent just built, using a real structure map of the changed files, and brings the concepts you miss back with SM-2 spaced repetition. It also writes rules for AI agents and a PROJECT.md that updates itself after each task.

Part of Seance, built for Kiroween 2026. Source and full docs: https://github.com/Vedant224/Kiroween

## Install

```
npm install --save-dev seance-cli
npx seance init
```

Or run it once without installing: `npx seance-cli init`. Needs Node >= 22.13 and git.

## Commands

Run `seance <command> --help` for all flags.

| Command | What it does |
|---|---|
| `seance init` | Asks a short checklist, then writes Kiro steering and `AGENTS.md` rules, `PROJECT.md`, `DECISIONS.md`, a sync hook, a dependency guard hook, a `seance-tutor` agent and `.seance/config.json`. It never overwrites a file you edited. To get a quiz in Kiro, pick `seance-tutor` in the agent selector before asking for a quiz: as a sub-agent it cannot continue a conversation. |
| `seance sync` | Updates the auto section of `PROJECT.md` from the git diff and saves a quiz on the changed files. Run it by hand or from the Kiro hook that `init` writes. |
| `seance quiz` | Prints a structure map summary, then asks 5 questions about the latest change. Missed questions become review cards. `--offline` makes questions from the code structure only. |
| `seance review` | Walks the review cards that are due today and reschedules them with SM-2. `--offline` grades by keywords. |
| `seance mcp` | An MCP server over stdio with five tools (`get_project_context`, `get_due_reviews`, `get_decisions`, `start_quiz`, `submit_answer`). |

Keep `node_modules` in your project's `.gitignore`, or `seance sync` can stop on git output that is too large.

## Privacy

- `--offline` sends nothing. `init`, `sync` and `mcp` make no network calls.
- With your own provider keys in the shell (`GEMINI_API_KEY` and `GEMINI_MODEL`, or the NVIDIA or OpenRouter variables), `quiz` sends excerpts of the changed JS/TS files, your written answers and the latest `DECISIONS.md` entry to those providers. It prints a notice first.
- With no provider keys, `quiz` offers the hosted Seance API by default (`https://seance-kiroween.netlify.app`, or the address in `SEANCE_API_URL`) and asks Yes or No once per run before sending code to it. No keeps everything local, and nothing is sent before you answer. `--offline` never asks and never sends; `SEANCE_API_URL=` (empty) turns the hosted API off.
- `seance review`: with your own keys and no `--offline`, it sends your explain answers to those providers. With the hosted API it asks "Send your answers to the Seance API (<host>) for grading?" only when an explain card is due.
- Secrets inside source code or in `DECISIONS.md` are not removed before sending.
- The CLI does not read `.env` files. No accounts, no database: state lives in `.seance/state.json` in your project.

## License

MIT
