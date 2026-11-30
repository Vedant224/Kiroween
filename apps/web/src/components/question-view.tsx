// One question of a quiz or review: prompt, "Grounded in" box, then the choices or the explain form, then Next.
// Used by the Quiz and Review screens. The prompt heading takes focus when a new question appears; Next takes focus after an answer.
import { useEffect, useRef } from "react";
import type { StructureMap } from "@seance/core";
import type { AnswerFlow } from "../lib/answer-flow.js";
import { displayText } from "../lib/display.js";
import { Badge } from "./ui/badge.js";
import { Button } from "./ui/button.js";
import { Card } from "./ui/card.js";
import { ChoiceList } from "./choice-list.js";
import { ExplainForm } from "./explain-form.js";
import { GroundedIn } from "./grounded-in.js";

interface QuestionViewProps {
  flow: AnswerFlow;
  map?: StructureMap | undefined;
  onChoose: (index: number) => void;
  onSubmitAnswer: (answer: string) => void;
  onNext: () => void;
}

export function QuestionView({ flow, map, onChoose, onSubmitAnswer, onNext }: QuestionViewProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, [flow.index]);
  // Once the answer is shown, keyboard focus goes to Next (the feedback is read from the live region).
  useEffect(() => {
    if (flow.phase === "revealed") nextRef.current?.focus();
  }, [flow.phase, flow.index]);

  const item = flow.items[flow.index];
  if (item === undefined) return null;
  const reveal = flow.reveals[flow.index];
  const isLast = flow.index === flow.items.length - 1;

  return (
    <Card>
      <p className="flex items-center gap-2 text-sm text-muted">
        Question {flow.index + 1} of {flow.items.length}
        <Badge>{item.concept}</Badge>
      </p>
      <h2 ref={headingRef} tabIndex={-1} className="mt-2 text-lg font-semibold outline-none">
        {displayText(item.prompt, 1_000)}
      </h2>
      <div className="mt-3">
        <GroundedIn item={item} map={map} />
      </div>
      {item.kind === "explain" ? (
        <ExplainForm key={item.id} phase={flow.phase} reveal={reveal?.kind === "graded" ? reveal : undefined} onSubmit={onSubmitAnswer} />
      ) : (
        <ChoiceList key={item.id} item={item} reveal={reveal?.kind === "choice" ? reveal : undefined} onChoose={onChoose} />
      )}
      {flow.phase === "revealed" ? (
        <Button ref={nextRef} className="mt-4" onClick={onNext}>
          {isLast ? "See results" : "Next"}
        </Button>
      ) : null}
    </Card>
  );
}
