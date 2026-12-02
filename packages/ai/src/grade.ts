// gradeExplanation: scores a student's written explanation against the question's rubric.
// The AI only says which key points the answer covers; we compute the score. With no AI, a keyword match is used.
import { AI_LIMITS, BLANK_ANSWER_FEEDBACK, buildGradeMessages, checkGrade, isBlankAnswer, keywordGrade } from "@seance/core";
import type { QuizItem, Rubric } from "@seance/core";
import { runChain } from "./chain.js";
import type { Attempt, ChainDeps } from "./chain.js";
import type { ProviderName } from "./providers.js";

export interface Grade {
  score: number; // 0 to 1, at most 2 decimals
  feedback: string; // at most 500 characters
  servedBy: ProviderName | "keyword";
  /** The model that answered; left out when `servedBy` is `keyword`. */
  model?: string;
  /** True when the score comes from keyword matching, which is only a rough guess. */
  rough: boolean;
  attempts: Attempt[];
}

// Larger than the reply needs: reasoning tokens of a reasoning model count against max_tokens.
const GRADE_MAX_TOKENS = 1_500;

/** Throws a RangeError unless the question is an explain question with a rubric and the answer is short enough. */
function checkInput(question: QuizItem, answerText: string): Rubric {
  if (typeof answerText !== "string") throw new RangeError("the answer must be a string");
  if (answerText.length > AI_LIMITS.maxAnswerChars) {
    throw new RangeError(`the answer has ${answerText.length} characters, the limit is ${AI_LIMITS.maxAnswerChars}`);
  }
  if (question?.kind !== "explain" || !question.rubric) {
    throw new RangeError("gradeExplanation needs an explain question with a rubric");
  }
  return question.rubric;
}

function keywordFeedback(rubric: Rubric, covered: number[]): string {
  const missing = rubric.keyPoints.filter((_, i) => !covered.includes(i));
  const head = `Matched ${covered.length} of ${rubric.keyPoints.length} key points by keywords (no AI was available).`;
  const tail = missing.length > 0 ? ` Not found: ${missing.join("; ")}.` : "";
  return `${head}${tail}`.slice(0, AI_LIMITS.maxFeedbackChars);
}

/** Grades with keywords only: no provider is called. */
function gradeByKeywords(rubric: Rubric, answer: string, attempts: Attempt[]): Grade {
  const { score, covered } = keywordGrade(rubric, answer);
  return { score, feedback: keywordFeedback(rubric, covered), servedBy: "keyword", rough: true, attempts };
}

export async function gradeExplanation(question: QuizItem, answerText: string, deps: ChainDeps): Promise<Grade> {
  const rubric = checkInput(question, answerText);

  // A blank answer is a sure 0, so no provider is asked.
  if (isBlankAnswer(answerText)) {
    return { score: 0, feedback: BLANK_ANSWER_FEEDBACK, servedBy: "keyword", rough: false, attempts: [] };
  }

  const request = { messages: buildGradeMessages(question, answerText), maxTokens: GRADE_MAX_TOKENS };
  const chain = await runChain(request, (json) => checkGrade(json, rubric, answerText), deps);
  if (chain.ok) {
    const { score, feedback } = chain.value;
    return { score, feedback, servedBy: chain.servedBy, model: chain.model, rough: false, attempts: chain.attempts };
  }
  return gradeByKeywords(rubric, answerText, chain.attempts);
}
