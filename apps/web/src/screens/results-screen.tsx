// Results screen: the score, who wrote the questions, what to review, and each question with its answer.
import { useEffect, useRef } from "react";
import type { AssembledQuiz, QuizSummary, StructureMap } from "@seance/core";
import { GroundedIn } from "../components/grounded-in.js";
import { Ghost, Pumpkin } from "../components/halloween.js";
import { Button } from "../components/ui/button.js";
import { Card } from "../components/ui/card.js";
import type { AnswerFlow } from "../lib/answer-flow.js";
import { displayText, gradedByLine, percent, servedByLine } from "../lib/display.js";

interface ResultsScreenProps {
  summary: QuizSummary;
  flow: AnswerFlow;
  quiz: AssembledQuiz;
  map: StructureMap;
  /** The line about new review cards, or the message that saving failed. */
  saveNote: string;
  onRetake: () => void;
  onReview: () => void;
  onAgain: () => void;
}

/** One question with the answer the user gave and how it went. */
function Recap({ flow, index, map }: { flow: AnswerFlow; index: number; map: StructureMap }) {
  const item = flow.items[index];
  const reveal = flow.reveals[index];
  if (item === undefined || reveal === undefined) return null;
  return (
    <Card>
      <h3 className="font-semibold">
        {index + 1}. {displayText(item.prompt, 1_000)}
      </h3>
      {reveal.kind === "choice" && item.kind !== "explain" ? (
        <p className="mt-1">
          Your answer: {displayText(item.choices[reveal.choiceIndex] ?? "", 500)}.{" "}
          {reveal.correct ? "Correct." : `Not quite. The answer is: ${displayText(item.choices[reveal.correctIndex] ?? "", 500)}`}
        </p>
      ) : null}
      {reveal.kind === "graded" ? (
        <div className="mt-1">
          <p className="whitespace-pre-wrap">Your answer: {displayText(reveal.answer, 2_000)}</p>
          <p>
            Score: {percent(reveal.score)}% ({gradedByLine(reveal.gradedBy, reveal.rough)})
          </p>
          <p className="whitespace-pre-wrap text-muted">{displayText(reveal.feedback, 600)}</p>
        </div>
      ) : null}
      <div className="mt-2">
        <GroundedIn item={item} map={map} />
      </div>
    </Card>
  );
}

export function ResultsScreen({ summary, flow, quiz, map, saveNote, onRetake, onReview, onAgain }: ResultsScreenProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const missed = [...new Set(summary.missed.map((item) => item.concept))];

  return (
    <div className="grid gap-4">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold outline-none">
        The spirits have spoken
      </h1>
      <Card className="flex items-start justify-between gap-4">
        <div>
          <p className="text-3xl font-bold text-accent">{percent(summary.result.score)}%</p>
          <p className="text-sm text-muted">Pass mark {percent(summary.passMark)}%</p>
          <p className="mt-2 font-semibold">{summary.gate.understood ? "The spirits are satisfied." : "Doubts remain."}</p>
          {missed.length === 0 ? null : <p className="mt-1">Missed concepts: {missed.map((concept) => displayText(concept, 60)).join(", ")}</p>}
          <p className="mt-2 text-sm text-muted">{servedByLine(quiz)}</p>
          <p className="mt-1 text-sm">{saveNote}</p>
        </div>
        {/* Plain decoration: a jack-o'-lantern when the gate is passed, a spooky ghost when doubts remain. */}
        {summary.gate.understood ? <Pumpkin className="glow-orange bob size-16 shrink-0" /> : <Ghost mood="spooky" className="glow-purple bob size-16 shrink-0" />}
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onRetake}>Banish doubts</Button>
        <Button variant="secondary" onClick={onReview}>
          Review cards
        </Button>
        <Button variant="secondary" onClick={onAgain}>
          Summon again
        </Button>
      </div>
      {flow.items.map((item, index) => (
        <Recap key={item.id} flow={flow} index={index} map={map} />
      ))}
    </div>
  );
}
