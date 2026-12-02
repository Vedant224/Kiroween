// Grades an explain answer: asks the Seance API, and grades by keywords in the browser when the API cannot be used (requirement 4.6).
// Never throws. `fetch` comes in through `deps`, so tests use a fake.
import { BLANK_ANSWER_FEEDBACK, isBlankAnswer, keywordGrade } from "@seance/core";
import type { QuizItem } from "@seance/core";
import type { GradedBy } from "./answer-flow.js";
import { postGrade } from "./api.js";
import type { ApiDeps } from "./api.js";
import { failureReason } from "./api-reply.js";

export interface GradeResult {
  score: number;
  rough: boolean;
  feedback: string;
  gradedBy: GradedBy;
}

export async function gradeAnswer(item: QuizItem, answer: string, deps: ApiDeps): Promise<GradeResult> {
  if (item.kind !== "explain") return { score: 0, rough: true, feedback: "", gradedBy: { servedBy: "keyword", local: true } };
  // A blank answer scores 0 here (changed Dec 2 after manual test): the API is not called.
  if (isBlankAnswer(answer)) return { score: 0, rough: false, feedback: BLANK_ANSWER_FEEDBACK, gradedBy: { servedBy: "keyword", local: true } };
  const reply = await postGrade(item, answer, deps);
  if (reply.ok) {
    const gradedBy: GradedBy = { servedBy: reply.value.servedBy, local: false };
    if (reply.value.model !== undefined) gradedBy.model = reply.value.model;
    return { score: reply.value.score, rough: reply.value.rough, feedback: reply.value.feedback, gradedBy };
  }
  return {
    score: keywordGrade(item.rubric ?? { keyPoints: [] }, answer).score,
    rough: true,
    feedback: `Seance API unavailable (${failureReason(reply.failure)}); graded by keywords.`,
    gradedBy: { servedBy: "keyword", local: true },
  };
}
