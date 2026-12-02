// Review screen: the due review cards, a "Banish doubts" run over them, "Practice now" when nothing is due, and a way to clear all cards.
import { useState } from "react";
import type { DueCard, QuizItem, SeanceState } from "@seance/core";
import { QuestionRun } from "../components/question-run.js";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Card } from "../components/ui/card.js";
import type { AnswerFlow } from "../lib/answer-flow.js";
import { displayText, plural } from "../lib/display.js";
import type { GradeResult } from "../lib/grade-answer.js";
import { practiceCards, reviewItems } from "../lib/session-results.js";

interface ReviewScreenProps {
  state: SeanceState;
  due: DueCard[];
  /** Cards dropped when the stored state was read. */
  dropped: number;
  /** The next date a card is due, when there is one. */
  nextDue: string | undefined;
  grade: (item: QuizItem, answer: string) => Promise<GradeResult>;
  /** Saves the finished review and returns the sentence to show. */
  onFinish: (flow: AnswerFlow) => string;
  onClear: () => void;
}

export function ReviewScreen({ state, due, dropped, nextDue, grade, onFinish, onClear }: ReviewScreenProps) {
  const [running, setRunning] = useState<QuizItem[] | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const cardCount = Object.keys(state.cards).length;
  const practice = due.length === 0 ? practiceCards(state) : [];

  if (running !== undefined) {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">Banish doubts</h1>
        <QuestionRun
          items={running}
          grade={grade}
          onDone={(flow) => {
            setMessage(onFinish(flow));
            setRunning(undefined);
          }}
        />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">Review</h1>
      {message === undefined ? null : (
        <p role="status" className="font-semibold">
          {message}
        </p>
      )}
      <p>{plural(cardCount, "review card", "review cards")} in this browser.</p>
      {dropped > 0 ? <p className="text-muted">{plural(dropped, "stored card was", "stored cards were")} not valid and left out.</p> : null}
      {due.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p>{cardCount === 0 ? "No review cards yet." : `No doubts to banish today. Next review: ${nextDue ?? "unknown"}.`}</p>
          {practice.length === 0 ? null : <Button onClick={() => setRunning(reviewItems(practice))}>Practice now</Button>}
        </div>
      ) : (
        <>
          <ul className="grid gap-2">
            {due.map(({ key, card }) => (
              <li key={key}>
                <Card>
                  <Badge>{card.concept}</Badge>
                  <p className="mt-1">{displayText(card.question.prompt, 1_000)}</p>
                  <p className="text-sm text-muted">Due {card.dueAt}</p>
                </Card>
              </li>
            ))}
          </ul>
          <div>
            <Button onClick={() => setRunning(reviewItems(due))}>Banish doubts</Button>
          </div>
        </>
      )}
      {cardCount === 0 ? null : confirming ? (
        <div role="alertdialog" aria-label="Clear all cards" className="rounded-md border border-danger p-3">
          <p>Delete all {cardCount} review cards from this browser?</p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setConfirming(false);
                onClear();
              }}
            >
              Delete
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Clear all cards
          </Button>
        </div>
      )}
    </div>
  );
}
