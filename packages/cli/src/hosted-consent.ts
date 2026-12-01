// The Yes/No question before code or answers go to the Seance API (Task 8, decision D1 by Vedant Nov 30):
// asked once per run, "Yes" preselected. Used by `seance quiz` and `seance review`.
import { toPlainText } from "@seance/core";
import type { Prompter } from "./prompter.js";
import { plural } from "./quiz-ui.js";

const YES = "yes";
const NO = "no";

/**
 * Asks whether to send `fileCount` files (`kb` KB) to the API for AI questions. True means send.
 * With `withDecision` the question also names the latest DECISIONS.md entry (Task 13); the KB figure counts the code files only.
 */
export async function askSendCode(prompter: Prompter, host: string, fileCount: number, kb: string, withDecision = false): Promise<boolean> {
  const extra = withDecision ? " and the latest DECISIONS.md entry" : "";
  const answer = await prompter.select({
    id: "consent:send-code",
    message: toPlainText(`Send ${fileCount} ${plural(fileCount, "file", "files")} (${kb} KB)${extra} to the Seance API (${host}) for AI questions? It passes them to Gemini, NVIDIA or OpenRouter.`),
    choices: [
      { value: YES, name: "Yes, send" },
      { value: NO, name: "No, use questions from the code structure" },
    ],
    default: YES,
  });
  return answer === YES;
}

/** Asks whether to send the typed answers to the API for grading. True means send. */
export async function askSendAnswers(prompter: Prompter, host: string): Promise<boolean> {
  const answer = await prompter.select({
    id: "consent:send-answers",
    message: toPlainText(`Send your answers to the Seance API (${host}) for grading?`),
    choices: [
      { value: YES, name: "Yes, send" },
      { value: NO, name: "No, grade by keywords" },
    ],
    default: YES,
  });
  return answer === YES;
}
