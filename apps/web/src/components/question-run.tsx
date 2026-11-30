// Runs a list of questions from the first to the last: owns the answer flow, grades explain answers and reports the finished flow.
// The Quiz screen and the Review screen both use it.
import { useReducer } from "react";
import type { QuizItem, StructureMap } from "@seance/core";
import { flowReducer, startFlow } from "../lib/answer-flow.js";
import type { AnswerFlow } from "../lib/answer-flow.js";
import type { GradeResult } from "../lib/grade-answer.js";
import { QuestionView } from "./question-view.js";

interface QuestionRunProps {
  items: QuizItem[];
  map?: StructureMap | undefined;
  grade: (item: QuizItem, answer: string) => Promise<GradeResult>;
  onDone: (flow: AnswerFlow) => void;
}

export function QuestionRun({ items, map, grade, onDone }: QuestionRunProps) {
  const [flow, dispatch] = useReducer(flowReducer, items, startFlow);

  async function submitAnswer(answer: string) {
    const item = flow.items[flow.index];
    if (item === undefined) return;
    dispatch({ type: "submit", answer });
    const result = await grade(item, answer);
    dispatch({ type: "graded", ...result });
  }

  function next() {
    // On the last question the flow is finished here, so the parent gets the final flow in one step.
    if (flow.outcomes.length >= flow.items.length) onDone(flowReducer(flow, { type: "next" }));
    else dispatch({ type: "next" });
  }

  return <QuestionView flow={flow} map={map} onChoose={(index) => dispatch({ type: "choose", index })} onSubmitAnswer={(answer) => void submitAnswer(answer)} onNext={next} />;
}
