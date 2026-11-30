// Quiz screen: "The spirits ask..." with one question at a time.
import type { QuizItem, StructureMap } from "@seance/core";
import { QuestionRun } from "../components/question-run.js";
import type { AnswerFlow } from "../lib/answer-flow.js";
import type { GradeResult } from "../lib/grade-answer.js";

interface QuizScreenProps {
  items: QuizItem[];
  map: StructureMap;
  /** Set when the questions were built in the browser because the API failed. */
  note: string | undefined;
  grade: (item: QuizItem, answer: string) => Promise<GradeResult>;
  onDone: (flow: AnswerFlow) => void;
}

export function QuizScreen({ items, map, note, grade, onDone }: QuizScreenProps) {
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">The spirits ask...</h1>
      {note === undefined ? null : <p className="text-muted">{note}</p>}
      <QuestionRun items={items} map={map} grade={grade} onDone={onDone} />
    </div>
  );
}
