# TEST_PLAN.md: manual test plan for Seance

> Written by the orchestrator on Dec 1 while Vedant was away. The step-by-step test plan is added in Job 4.

## Decisions to review
Every decision below was taken by the orchestrator with the recommended default because Vedant was away. Each one is also in the matching spec's open questions, marked "(Dec 1, default taken, Vedant away)".

### Job 1: decision log (Task 13)
1. Task number: the decision log is **Task 13**, so Tasks 10-12 keep their numbers. It was done before them.
2. `DECISIONS.md` is **create-only** (like PROJECT.md, no manifest hash), because agents edit it after every task. `init` never rewrites it. To get a fresh template, delete it and re-run `init`.
3. The agent rule is **one bullet in the existing generated `seance-project.md` steering**, so the AGENTS.md block carries it too. No new steering file.
4. Entry format: `## YYYY-MM-DD Task <id>: <title>` + bullets `Built`, `Stuck`, `Options`, `Chose`, `Why`, `Open questions` (`none` when empty). The parser accepts bold labels and any letter case, and ignores HTML comments and code fences.
5. "Latest entry" = the **last entry in the file**, not the newest date (agents append; backfilled dates are older).
6. Caps: 256 KB file, last 200 entries, 1,000 chars per field, 4,096 chars of entry text in a prompt.
7. "New entry" for `seance sync` = the entry count grew or the latest heading's hash changed, compared with a new top-level `decisionLog` key in `.seance/state.json`. No warning on the first or baseline sync. A missing `DECISIONS.md` prints a one-line hint, a non-UTF-8 or too-large file prints a "skipped" line, and the exit code never changes.
8. The decision question is **AI-only**. `--offline` and runs without keys or API never read `DECISIONS.md`, so the structural quiz is exactly as before. Only the latest entry is used, and only when it has both Chose and Why.
9. The decision question is an MCQ that **replaces one code MCQ** (the quiz stays at 5). After review it has a reserved slot, so the model's ordering does not matter. It is kept only when the correct choice shares at least half its key terms with Chose/Why and no wrong choice does.
10. Hosted path: `/api/quiz` accepts an optional `decision` string (max 4,096 chars), which the server parses again. The web app does not send it. The CLI send notice and the hosted consent question name `DECISIONS.md`.
11. This repo's `.kiro/steering/structure.md` now also says to add a `DECISIONS.md` entry after each task. You did not ask for this, so revert that line if you don't want it.
### Job 2: MCP server + Seance power (Task 11)
12. **Dependency check passed, with one exception to review.** `@modelcontextprotocol/sdk` 1.32.2 was published Oct 23 (39 days old). Its 2026 advisories are fixed in 1.32.0 and concern HTTP transports, not stdio. `npm audit` is clean. Of the 89 packages it added, `hono`, `ip-address` and `jose` were under 7 days old and are pinned older with `overrides`. **`cross-spawn` is pinned to 7.1.2, which is 2 days old**, because every older 7.x has the critical Windows command injection GHSA-ghv9-86vm-4v8m and fails `npm audit`. The alternative was to skip Job 2. To undo it, set `"cross-spawn": "7.0.6"` (audit then fails) or remove the SDK.
13. The MCP server makes **no network calls**: `start_quiz` returns structural questions, and explain answers get keyword grading. Kiro's agent is already an AI.
14. **Answers stay on the server.** Questions get opaque ids `q1..qN` and are answered in order. At most 4 quiz sessions are kept, each expires after 60 idle minutes, and an unfinished quiz saves nothing.
15. **Review stays in the CLI.** `get_due_reviews` is read-only.
16. Caps: 64 KB per tool result, 32 KB of PROJECT.md, 20 due cards, 3 decisions by default (max 10), 64 input elements.
17. `seance init` does **not** write `.kiro/settings/mcp.json` in user projects; it prints a one-line tip. The generated `seance-tutor` agent lists `@seance` and `@power-seance-seance` with `includePowers: true`. If Kiro rejects a selector for a server that is not configured, change it to `@mcp`.
18. The power's `mcp.json` runs `npx -y seance-cli@0.1.0 mcp`. The name is a placeholder until Job 3 fixes it, and it is pinned.
19. **`.kiro/settings/mcp.json` was not created**, because Kiro's permission rules deny agent writes under `.kiro/settings/`. Create it by hand with this content (then `npm test` runs `mcp-settings.test.ts` instead of skipping it):
```json
{
  "mcpServers": {
    "seance": {
      "command": "node",
      "args": ["packages/cli/dist/index.js", "mcp"],
      "disabled": false,
      "autoApprove": ["get_project_context", "get_due_reviews", "get_decisions", "start_quiz", "submit_answer"]
    }
  }
}
```
