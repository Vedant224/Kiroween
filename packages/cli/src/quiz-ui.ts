// Small helpers shared by `seance quiz` and `seance review`: the local date, a check for paths read from the state file,
// and asking one question (print, prompt, check or grade) through the Prompter. Every text from outside goes through toPlainText.
import { stat } from "node:fs/promises";
import { AI_LIMITS, BLANK_ANSWER_FEEDBACK, isBlankAnswer, toPlainText } from "@seance/core";
import type { AnswerOutcome, QuizItem } from "@seance/core";
import type { Prompter } from "./prompter.js";
import type { QuizBackend } from "./quiz-backend.js";

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** The local calendar date as YYYY-MM-DD: `dueAt` is a date the user reads (open question 15). */
export function localDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

// Moved to @seance/core in Task 11 (the MCP views use it too); re-exported so the CLI imports stay the same.
// Paths come from `.seance/state.json` or git, so they are checked before a file is read and sent to a provider.
export { isSafeRelativePath } from "@seance/core";

export interface AskContext {
  prompter: Prompter;
  out: (line: string) => void;
  backend: QuizBackend;
}

/**
 * Asks one question and returns the outcome. A choice question is a `select` (values "0".."3"); an explain question is a `text`
 * graded by `backend.grade`. `beforeGrade` runs just before a grade call, so the caller can print its network notice once.
 */
export async function askQuestion(ctx: AskContext, item: QuizItem, label: string, beforeGrade?: () => void): Promise<AnswerOutcome> {
  const header = toPlainText(`${label} [${item.concept}] ${item.source?.path ?? ""}`);
  const prompt = toPlainText(item.prompt);
  if (item.kind === "explain") {
    const typed = await ctx.prompter.text({ id: `answer:${item.id}`, message: `${header}\n${prompt}`, maxLength: AI_LIMITS.maxAnswerChars });
    // A blank answer scores 0 here (changed Dec 2 after manual test): no backend call and no "sending your answers" notice.
    const blank = isBlankAnswer(typed);
    if (!blank) beforeGrade?.();
    const grade = blank ? { score: 0, feedback: BLANK_ANSWER_FEEDBACK, rough: false } : await ctx.backend.grade(item, typed.slice(0, AI_LIMITS.maxAnswerChars));
    ctx.out(`Explanation score: ${Math.round(grade.score * 100)}%${grade.rough ? " (rough keyword match)" : ""}`);
    const feedback = toPlainText(grade.feedback);
    if (feedback !== "") ctx.out(feedback);
    return { questionId: item.id, kind: "graded", score: grade.score, rough: grade.rough };
  }
  const choices = item.choices.map((choice, index) => ({ value: String(index), name: toPlainText(choice) || "(empty)" }));
  const picked = await ctx.prompter.select({ id: `answer:${item.id}`, message: `${header}\n${prompt}`, choices });
  const choiceIndex = Number(picked);
  const correct = choiceIndex === item.answerIndex;
  ctx.out(correct ? "Correct." : `Not quite. The answer is: ${choices[item.answerIndex]?.name ?? ""}`);
  return { questionId: item.id, kind: "choice", choiceIndex, correct };
}
