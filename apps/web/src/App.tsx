// The app shell. It holds the current screen, the current run (files, map, questions), the stored review cards,
// and wires the screens to the lib functions: API calls, quiz assembly, scoring and saving.
import { useMemo, useState } from "react";
import { assembleQuiz, emptyState, nextDueDate, reorderChoices } from "@seance/core";
import type { AssembledQuiz, QuizItem, QuizSummary, SourceFile, StructureMap } from "@seance/core";
import { NightSky } from "./components/halloween.js";
import { TopBar } from "./components/top-bar.js";
import type { Screen } from "./components/top-bar.js";
import { DEMO_FILES } from "./demo/demo-files.js";
import type { AnswerFlow } from "./lib/answer-flow.js";
import { postQuiz, postStructure } from "./lib/api.js";
import type { ApiDeps } from "./lib/api.js";
import { failureMessage, failureReason } from "./lib/api-reply.js";
import { plural } from "./lib/display.js";
import { gradeAnswer } from "./lib/grade-answer.js";
import { createScreenGuard } from "./lib/screen-guard.js";
import { SAVE_FAILED_NOTE, dueForToday, finishQuizRun, finishReviewRun } from "./lib/session-results.js";
import { safeStorage } from "./lib/storage.js";
import { STORAGE_KEYS, consentJson, parseConsent, parseLastResult, parseStoredState } from "./lib/stored-state.js";
import { MapScreen } from "./screens/map-screen.js";
import { ProjectScreen } from "./screens/project-screen.js";
import { QuizScreen } from "./screens/quiz-screen.js";
import { ResultsScreen } from "./screens/results-screen.js";
import { ReviewScreen } from "./screens/review-screen.js";
import { SummonScreen } from "./screens/summon-screen.js";

/** `fetch` is wrapped so it is always called on the global object. */
const apiDeps: ApiDeps = { fetch: (input, init) => globalThis.fetch(input, init) };

/** One pass through the app for one set of files. */
interface Run {
  id: number;
  source: "demo" | "paste";
  files: SourceFile[];
  map: StructureMap;
  seed: number;
  /** 0 for the first quiz; each "Banish doubts" retake adds 1 and reshuffles the choices. */
  attempt: number;
  quiz?: AssembledQuiz;
  /** Shown above the quiz when the questions were built in the browser. */
  note?: string;
}

interface Finished {
  summary: QuizSummary;
  flow: AnswerFlow;
  saveNote: string;
}

const NOTHING_TO_ASK = "The spirits found nothing to ask about. Try code with functions, classes or exports.";

function randomSeed(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
}

export function App() {
  const storage = useMemo(() => safeStorage(() => globalThis.localStorage), []);
  // The guard tells a slow request whether the user has left the screen that started it (requirement 2.7a).
  const guard = useMemo(() => createScreenGuard<Screen>("summon"), []);
  const [screen, setScreenState] = useState<Screen>("summon");
  const [stored, setStored] = useState(() => parseStoredState(storage.read(STORAGE_KEYS.state)));
  const [lastResult, setLastResult] = useState(() => parseLastResult(storage.read(STORAGE_KEYS.lastResult)));
  const [consent, setConsent] = useState(() => parseConsent(storage.read(STORAGE_KEYS.consent)));
  const [run, setRun] = useState<Run | undefined>(undefined);
  const [finished, setFinished] = useState<Finished | undefined>(undefined);
  const [busy, setBusy] = useState<"structure" | "quiz" | undefined>(undefined);
  const [summonError, setSummonError] = useState<string | undefined>(undefined);
  const [mapError, setMapError] = useState<string | undefined>(undefined);

  const { due } = dueForToday(stored.state, new Date());
  const grade = (item: QuizItem, answer: string) => gradeAnswer(item, answer, apiDeps);

  function setScreen(next: Screen) {
    guard.move(next);
    setScreenState(next);
  }

  // ---- Summon: post the files to /api/structure and open the map ----
  async function startRun(source: "demo" | "paste", files: SourceFile[]) {
    if (busy !== undefined) return;
    setBusy("structure");
    setSummonError(undefined);
    const ticket = guard.ticket();
    const reply = await postStructure(files, apiDeps);
    setBusy(undefined);
    if (!guard.isCurrent(ticket)) return;
    if (!reply.ok) {
      setSummonError(failureMessage(reply.failure));
      return;
    }
    setRun({ id: Date.now(), source, files, map: reply.value, seed: randomSeed(), attempt: 0 });
    setFinished(undefined);
    setMapError(undefined);
    setScreen("map");
  }

  function summonPasted(file: SourceFile, dontAskAgain: boolean) {
    if (dontAskAgain) {
      storage.write(STORAGE_KEYS.consent, consentJson(new Date()));
      setConsent(true);
    }
    void startRun("paste", [file]);
  }

  function forgetConsent() {
    storage.remove(STORAGE_KEYS.consent);
    setConsent(false);
  }

  // ---- Map: ask /api/quiz; build the questions in the browser when that fails ----
  async function summonQuestions() {
    if (run === undefined || busy !== undefined) return;
    setBusy("quiz");
    setMapError(undefined);
    const ticket = guard.ticket();
    const reply = await postQuiz(run.files, run.seed, 0, apiDeps);
    setBusy(undefined);
    if (!guard.isCurrent(ticket)) return;
    const quiz = assembleQuiz(reply.ok ? reply.value : null, run.map, { seed: run.seed, attempt: 0 });
    if (quiz.questions.length === 0) {
      setMapError(NOTHING_TO_ASK);
      return;
    }
    const next: Run = { ...run, quiz, attempt: 0 };
    if (!reply.ok) next.note = `Seance API unavailable (${failureReason(reply.failure)}); questions from the code structure.`;
    else delete next.note;
    setRun(next);
    setScreen("quiz");
  }

  // ---- Quiz done: score it, add missed questions to the review cards, save ----
  function quizDone(flow: AnswerFlow) {
    if (run?.quiz === undefined) return;
    const result = finishQuizRun({ flow, quiz: run.quiz, source: run.source, state: stored.state, now: new Date() });
    const saved = storage.write(STORAGE_KEYS.state, JSON.stringify(result.state));
    storage.write(STORAGE_KEYS.lastResult, JSON.stringify(result.lastResult));
    setStored({ state: result.state, status: "ok", dropped: 0 });
    setLastResult(result.lastResult);
    setFinished({ summary: result.summary, flow, saveNote: saved ? result.cardsLine : SAVE_FAILED_NOTE });
    setScreen("results");
  }

  // "Banish doubts" on the results screen: the same questions, choices reshuffled (decision D3).
  function retake() {
    if (run === undefined) return;
    setRun({ ...run, attempt: run.attempt + 1 });
    setFinished(undefined);
    setScreen("quiz");
  }

  // ---- Review ----
  function reviewDone(flow: AnswerFlow): string {
    const result = finishReviewRun({ flow, state: stored.state, now: new Date() });
    const saved = storage.write(STORAGE_KEYS.state, JSON.stringify(result.state));
    setStored({ state: result.state, status: "ok", dropped: stored.dropped });
    const next = result.nextDue === undefined ? "" : ` Next review: ${result.nextDue}.`;
    return `Reviewed ${plural(result.reviewed, "card", "cards")}.${next}${saved ? "" : ` ${SAVE_FAILED_NOTE}`}`;
  }

  function clearCards() {
    storage.remove(STORAGE_KEYS.state);
    setStored({ state: emptyState(), status: "empty", dropped: 0 });
  }

  return (
    <>
      <NightSky />
      <TopBar screen={screen} dueCount={due.length} onGo={setScreen} />
      <main className="mx-auto max-w-4xl p-4">
        {screen === "summon" ? (
          <SummonScreen
            busy={busy !== undefined}
            error={summonError}
            lastResult={lastResult}
            consent={consent}
            onDemo={() => void startRun("demo", DEMO_FILES)}
            onPaste={summonPasted}
            onForgetConsent={forgetConsent}
          />
        ) : null}
        {screen === "map" && run !== undefined ? <MapScreen map={run.map} busy={busy === "quiz"} error={mapError} onSummonQuestions={() => void summonQuestions()} /> : null}
        {screen === "quiz" && run?.quiz !== undefined ? (
          <QuizScreen
            key={`${run.id}-${run.attempt}`}
            items={run.quiz.questions.map((question) => reorderChoices(question, run.attempt))}
            map={run.map}
            note={run.note}
            grade={grade}
            onDone={quizDone}
          />
        ) : null}
        {screen === "results" && run?.quiz !== undefined && finished !== undefined ? (
          <ResultsScreen
            summary={finished.summary}
            flow={finished.flow}
            quiz={run.quiz}
            map={run.map}
            saveNote={finished.saveNote}
            onRetake={retake}
            onReview={() => setScreen("review")}
            onAgain={() => setScreen("summon")}
          />
        ) : null}
        {screen === "review" ? (
          <ReviewScreen
            state={stored.state}
            due={due}
            dropped={stored.dropped}
            nextDue={nextDueDate(stored.state.cards)}
            grade={grade}
            onFinish={reviewDone}
            onClear={clearCards}
          />
        ) : null}
        {screen === "project" ? <ProjectScreen /> : null}
      </main>
    </>
  );
}
