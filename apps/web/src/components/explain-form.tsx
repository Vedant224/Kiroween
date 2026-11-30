// The answer box of an explain question, from typing to the graded result. The graded text is shown as plain text.
import { useState } from "react";
import { AI_LIMITS } from "@seance/core";
import type { AnswerFlow, Reveal } from "../lib/answer-flow.js";
import { displayText, gradedByLine, percent } from "../lib/display.js";
import { Button } from "./ui/button.js";
import { Textarea } from "./ui/textarea.js";

interface ExplainFormProps {
  phase: AnswerFlow["phase"];
  reveal: Extract<Reveal, { kind: "graded" }> | undefined;
  onSubmit: (answer: string) => void;
}

export function ExplainForm({ phase, reveal, onSubmit }: ExplainFormProps) {
  const [answer, setAnswer] = useState("");
  const locked = phase !== "asking";
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && answer.trim() !== "") onSubmit(answer);
      }}
    >
      <label htmlFor="explain-answer" className="block text-sm font-semibold">
        Your explanation
      </label>
      <Textarea id="explain-answer" rows={5} maxLength={AI_LIMITS.maxAnswerChars} value={reveal === undefined ? answer : reveal.answer} readOnly={locked} onChange={(event) => setAnswer(event.target.value)} />
      <p className="mt-1 text-xs text-muted">
        {answer.length} / {AI_LIMITS.maxAnswerChars}. Your answer is sent to the Seance API and an AI provider for grading.
      </p>
      <Button type="submit" className="mt-2" disabled={locked || answer.trim() === ""}>
        Submit answer
      </Button>
      <div aria-live="polite" className="mt-3 min-h-6">
        {phase === "grading" ? <p>The spirits are grading...</p> : null}
        {reveal === undefined ? null : (
          <div>
            <p className="font-semibold">Score: {percent(reveal.score)}%</p>
            <p className="whitespace-pre-wrap">{displayText(reveal.feedback, 600)}</p>
            <p className="text-sm text-muted">{gradedByLine(reveal.gradedBy, reveal.rough)}</p>
          </div>
        )}
      </div>
    </form>
  );
}
