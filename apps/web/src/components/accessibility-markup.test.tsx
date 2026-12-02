// Markup checks (example X14) for the accessibility fixes after the Task 9 review. They render to a string with react-dom/server,
// so no DOM or browser is needed. Focus moves cannot be tested this way; they are in the manual check (tasks.md step 12).
import { emptyState, dueCards } from "@seance/core";
import type { QuizItem, ReviewCard, SeanceState } from "@seance/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChoiceList } from "./choice-list.js";
import { ConsentPanel } from "./consent-panel.js";
import { ErrorBoundary, ErrorFallback } from "./error-boundary.js";
import { ReviewScreen } from "../screens/review-screen.js";

const MCQ: Extract<QuizItem, { kind: "mcq" | "what-if" }> = {
  id: "q1",
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  choices: ["src/math.ts", "src/other.ts", "src/index.ts"],
  answerIndex: 0,
  source: { path: "src/math.ts", line: 1 },
  origin: "structural",
};

const noop = () => {};

describe("X14 ChoiceList", () => {
  it("before an answer: enabled buttons without aria-disabled", () => {
    const html = renderToStaticMarkup(<ChoiceList item={MCQ} reveal={undefined} onChoose={noop} />);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
  });

  it("after an answer: aria-disabled on every choice, no disabled attribute, labels in words", () => {
    const html = renderToStaticMarkup(<ChoiceList item={MCQ} reveal={{ kind: "choice", choiceIndex: 1, correct: false, correctIndex: 0 }} onChoose={noop} />);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html).toContain("(your pick)");
    expect(html).toContain("(correct answer)");
    expect(html).toContain("Not quite. The answer is: src/math.ts");
  });
});

describe("X14 ConsentPanel", () => {
  it("is a dialog named by its focusable heading", () => {
    const html = renderToStaticMarkup(<ConsentPanel kb={3} onYes={noop} onCancel={noop} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-labelledby="consent-title"');
    expect(html).toMatch(/<h2[^>]*id="consent-title"[^>]*tabindex="-1"|<h2[^>]*tabindex="-1"[^>]*id="consent-title"/);
    expect(html).toContain("Send your code?");
  });
});

describe("X14 ErrorBoundary", () => {
  it("passes children through, and shows the fallback once it has failed", () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const boundary = new ErrorBoundary({ children: "the app" });
    expect(boundary.render()).toBe("the app");
    boundary.state = ErrorBoundary.getDerivedStateFromError();
    expect(renderToStaticMarkup(<>{boundary.render()}</>)).toContain("Something went wrong");
  });
});

describe("X14 ErrorFallback", () => {
  it("shows plain text and a Start again button", () => {
    const html = renderToStaticMarkup(<ErrorFallback onReset={noop} />);
    expect(html).toContain("Something went wrong. Reload the page, or press the button to start again.");
    expect(html).toContain("Start again");
    expect(html).toContain('role="alert"');
  });
});

describe("ReviewScreen Practice now (changed Dec 2, release)", () => {
  const card = (dueAt: string): ReviewCard => ({ ease: 2.5, interval: 6, repetitions: 2, dueAt, concept: "exports", question: MCQ, addedAt: "2026-11-01", reviews: 1 });
  const stateWith = (dueAt: string): SeanceState => ({
    ...emptyState(),
    cards: { "exports:00000001": card(dueAt) },
  });
  const render = (state: SeanceState, today: string) =>
    renderToStaticMarkup(
      <ReviewScreen state={state} due={dueCards(state.cards, today).due} dropped={0} nextDue={dueAt(state)} grade={async () => ({ score: 1, rough: false, feedback: "", gradedBy: { servedBy: "keyword", local: true } })} onFinish={() => ""} onClear={noop} />,
    );
  const dueAt = (state: SeanceState) => Object.values(state.cards)[0]?.dueAt;
  it("shows the no-doubts text and a button when cards exist but none is due", () => {
    const html = render(stateWith("2026-12-20"), "2026-11-30");
    expect(html).toContain("No doubts to banish today. Next review: 2026-12-20.");
    expect(html).toMatch(/<button[^>]*>Practice now<\/button>/);
    expect(html).not.toContain("Banish doubts");
  });
  it("shows no Practice now when a card is due or there are no cards", () => {
    expect(render(stateWith("2026-11-29"), "2026-11-30")).not.toContain("Practice now");
    expect(render(emptyState(), "2026-11-30")).not.toContain("Practice now");
  });
});
