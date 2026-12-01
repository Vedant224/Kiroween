---
inclusion: always
---
# Structure
- `packages/core/src/` pure logic, no I/O. One module per concern; tests beside code as `*.test.ts`.
- `packages/ai/src/` AI provider chain (network I/O allowed); prompts and zod schemas it uses live in core.
- `packages/cli/src/commands/<command>.ts` one file per CLI command.
- `packages/power/` Kiro power (`plugin.json`, `skills/`, `mcp.json`). `apps/web/` Vite app, `apps/web/netlify/functions/` API.
- `scripts/` small Node helpers (`.mjs`) used by hooks. `docs/` KIRO_USAGE.md and usage-log.md.
- Names: kebab-case files, camelCase functions, PascalCase types/components. Named exports only.
- After each task: update `PROJECT.md` (task status) and `docs/KIRO_USAGE.md` (what Kiro feature helped), and add an entry to `DECISIONS.md`.
- After each task or working milestone, once tests pass: stage files by name, commit as `Task N: <what changed>`, then `git push origin main`. Never commit failing tests, `.env`, or secrets; never force-push.
- Fix review findings in the same task, spec first when a finding is a spec gap. At most 2 review rounds per task: after round 2, fix only blockers and list the rest as known limits in the spec's open questions.
- If a task passes about 150 credits or 2 hours, stop and report to the user before continuing.
