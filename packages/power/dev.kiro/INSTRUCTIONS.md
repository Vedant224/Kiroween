# Seance

Seance quizzes the developer on the code the AI agent just built, and brings missed concepts back with spaced repetition.

The `seance` MCP server runs on this computer and makes no network requests. Tools:
- `get_project_context`: PROJECT.md, the last sync, the pending quiz's files and how many review cards are due.
- `get_due_reviews`: review cards due today (read-only; the developer reviews them with `seance review`).
- `get_decisions`: the latest entries of DECISIONS.md.
- `start_quiz`: starts a quiz on the latest change and returns the first question.
- `submit_answer`: checks one answer, returns the next question and, at the end, the score.

The only file it writes is `.seance/state.json`, once when a quiz finishes. Use the `quiz-me` skill to run a quiz. In Kiro, pick the `seance-tutor` agent in the agent selector before asking for a quiz: as a sub-agent it cannot continue a conversation.
