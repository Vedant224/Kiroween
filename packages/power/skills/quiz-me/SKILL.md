---
name: quiz-me
description: Quiz the developer on the code the AI just built. Use when the user says "quiz me", "test my understanding" or asks what is due for review.
---

# Quiz me

Check that the developer understands the latest change. Use the Seance tools; never write or change code.

1. Call `start_quiz`. If it returns `quizId: null`, tell the user the `note` and stop.
2. Show the `summary` lines so the user sees what the quiz is about.
3. Ask one question at a time. For a choice question, list the choices with the `number` the tool gives each one (they start at 1). For an explain question, ask for a short written answer.
4. Pass the user's answer to `submit_answer` as `choiceNumber` (the number the user picked, exactly as shown; never subtract 1) or `choiceText` (the exact choice text) for a choice question, and as `text` for an explain question. Use the question's `id` as `questionId`.
5. Say whether the answer was correct and show the right answer from the result. For an explain question, show the feedback and key points.
6. Ask the `next` question and repeat from step 3 until `next` is null.
7. Report the `final` result: the score against the pass mark, the `gateLine`, the missed concepts and how many review cards were added. If `saved` is false, say why (`note`).
8. Call `get_due_reviews`. If cards are due, tell the user to run `seance review` in a terminal.

Rules:
- Never reveal or guess an answer before `submit_answer` returns it.
- Do not skip, reorder or rephrase the questions.
- If a tool returns an error, show its message and stop.
