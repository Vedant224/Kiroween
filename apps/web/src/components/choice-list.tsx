// The choices of an mcq or what-if question as real buttons. After an answer the picked and the correct choice are marked in words,
// and the buttons switch to aria-disabled (still focusable, not dimmed).
import type { QuizItem } from "@seance/core";
import type { Reveal } from "../lib/answer-flow.js";
import { displayText } from "../lib/display.js";
import { Button } from "./ui/button.js";

interface ChoiceListProps {
  item: Extract<QuizItem, { kind: "mcq" | "what-if" }>;
  reveal: Extract<Reveal, { kind: "choice" }> | undefined;
  onChoose: (index: number) => void;
}

export function ChoiceList({ item, reveal, onChoose }: ChoiceListProps) {
  // After an answer the buttons use aria-disabled, not `disabled`: they keep keyboard focus and are not dimmed,
  // so "(your pick)" and "(correct answer)" stay readable.
  const locked = reveal !== undefined;
  return (
    <>
      <ul className="mt-3 grid gap-2">
        {item.choices.map((choice, index) => {
          const picked = reveal?.choiceIndex === index;
          const isAnswer = reveal?.correctIndex === index;
          return (
            <li key={index}>
              <Button
                variant="secondary"
                className={locked ? "w-full cursor-default justify-start text-left" : "w-full justify-start text-left"}
                aria-disabled={locked ? "true" : undefined}
                onClick={locked ? undefined : () => onChoose(index)}
              >
                {displayText(choice, 500)}
                {picked ? " (your pick)" : ""}
                {reveal !== undefined && isAnswer ? " (correct answer)" : ""}
              </Button>
            </li>
          );
        })}
      </ul>
      <div aria-live="polite" className="mt-3 min-h-6 font-semibold">
        {reveal === undefined ? null : reveal.correct ? <span className="text-success">Correct</span> : <span className="text-danger">Not quite. The answer is: {displayText(item.choices[reveal.correctIndex] ?? "", 500)}</span>}
      </div>
    </>
  );
}
