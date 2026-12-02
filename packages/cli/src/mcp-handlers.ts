// The five tools of `seance mcp` as plain async functions (Task 11): they read files in the project folder, keep quiz sessions
// in memory and save one `.seance/state.json` write per finished quiz. They never touch the MCP SDK, never use the network
// and never write to stdout. Pure decisions are in @seance/core (mcp-quiz, mcp-views, mcp-tools).
import { readChainConfig } from "@seance/ai";
import {
  BLANK_ANSWER_FEEDBACK,
  DECISIONS_PATH,
  DECISION_LIMITS,
  MCP_LIMITS,
  QUIZ_ID_PATTERN,
  STATE_PATH,
  SubmitAnswerInputSchema,
  applyQuizResult,
  currentQuestion,
  decisionsView,
  dueReviewsView,
  emptyStore,
  finishSession,
  findQuiz,
  formatMapSummary,
  formatQuizResult,
  isBlankAnswer,
  mcpError,
  openQuiz,
  parseDecisionLog,
  pickQuizFiles,
  projectContextView,
  pruneStore,
  quizSeed,
  readProgress,
  reorderChoices,
  shownQuestionId,
  submitAnswer,
  toPlainText,
  toolText,
} from "@seance/core";
import type { Card, McpQuiz, McpQuizStore, QuizApply, QuizItem, ToolReply } from "@seance/core";
import { createGitRunner, type GitRunner } from "./git.js";
import { errorCode, readExisting, type WriteOps } from "./init-fs.js";
import { createBackend } from "./quiz-backend.js";
import { choosePaths, readMap, usable } from "./quiz-input.js";
import { readGate, readState, saveWithRetry } from "./quiz-io.js";
import { isSafeRelativePath, localDate } from "./quiz-ui.js";

export interface McpDeps {
  cwd: string;
  err: (line: string) => void; // stderr, one line per call
  now: () => Date;
  randomId: () => string; // `mq_` + 16 hex characters
  git?: GitRunner; // tests: a fake runner
  fs?: Partial<WriteOps>; // tests only: make a write fail at a chosen step
}

export interface McpHandlers {
  getProjectContext(): Promise<ToolReply>;
  getDueReviews(): Promise<ToolReply>;
  getDecisions(input: { count?: number }): Promise<ToolReply>;
  startQuiz(): Promise<ToolReply>;
  submitAnswer(input: unknown): Promise<ToolReply>;
}

type AnswerInput = { questionId: string; choiceNumber?: number; choiceText?: string; text?: string };
type Grade = { score: number; feedback: string };
const HOW =
  "Ask the user this question and show its choices with the numbers from the choices list. Then call submit_answer with choiceNumber (the number the user picked, as shown, starting at 1) or choiceText (the exact text of the choice), or with text for an explain question. Never subtract 1.";
const NO_PENDING = "no pending quiz; run seance sync after a change";
const NOTHING_TO_QUIZ = "nothing to quiz on (no readable JS or TS files)";

/** Creates the handlers for one project folder. `root` is already resolved (`resolveRoot`). */
export function createMcpHandlers(root: string, deps: McpDeps): McpHandlers {
  let store: McpQuizStore = emptyStore();
  // Quiz calls run one after another, so two answers to the same quiz cannot interleave and each finished quiz is saved alone.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };
  const nowMs = (): number => deps.now().getTime();
  const backend = createBackend("offline", { config: readChainConfig({}) }); // no providers: keyword grading and structural questions only

  /** Runs a tool, turns a throw into the `internal` error and writes the one stderr line (tool, ok or error code, ms). */
  async function run(tool: string, task: () => Promise<ToolReply>): Promise<ToolReply> {
    const started = nowMs();
    let reply: ToolReply;
    let errorName = "";
    try {
      reply = await task();
    } catch (error) {
      reply = mcpError("internal");
      errorName = ` (${error instanceof Error ? toPlainText(error.name, { maxChars: 40 }) : "Error"})`;
    }
    deps.err(`seance mcp: ${tool} ${reply.ok ? "ok" : reply.code} ${Math.max(0, nowMs() - started)}ms${errorName}`);
    return reply;
  }

  async function readProject(): Promise<string | undefined> {
    const found = await readExisting(root, "PROJECT.md", MCP_LIMITS.maxProjectReadBytes);
    return found?.type === "file" ? found.content : undefined;
  }

  const getProjectContext = (): Promise<ToolReply> =>
    run("get_project_context", async () => {
      const read = await readState(root);
      const projectText = await readProject();
      let summary: string[] = [];
      const pending = read.ok ? read.state.pendingQuiz : undefined;
      if (pending !== undefined) {
        const paths = pickQuizFiles(pending.files.filter(isSafeRelativePath));
        summary = formatMapSummary((await readMap(root, paths)).map);
      }
      return projectContextView({ projectText, state: read.ok ? read.state : undefined, summary, today: localDate(deps.now()) });
    });

  const getDueReviews = (): Promise<ToolReply> =>
    run("get_due_reviews", async () => {
      const read = await readState(root);
      if (!read.ok) return mcpError("state-invalid");
      return dueReviewsView(read.state.cards as Record<string, Card>, localDate(deps.now()));
    });

  const getDecisions = (input: { count?: number }): Promise<ToolReply> =>
    run("get_decisions", async () => {
      const found = await readExisting(root, DECISIONS_PATH, DECISION_LIMITS.maxFileBytes);
      const log = found?.type === "file" ? parseDecisionLog(found.content) : undefined;
      return decisionsView(log, input.count);
    });

  const startQuiz = (): Promise<ToolReply> =>
    serial(() =>
      run("start_quiz", async () => {
        const read = await readState(root);
        if (!read.ok) return mcpError("state-invalid");
        const pending = read.state.pendingQuiz;
        const paths = await choosePaths(deps.git ?? createGitRunner(root), pending?.files);
        if (paths === undefined) return toolText({ quizId: null, note: NO_PENDING });
        const { map, files } = await readMap(root, paths);
        const parsed = map.files.filter((file) => file.parsed).length;
        const seed = quizSeed(pending, paths);
        const attempt = readProgress(pending).attempts;
        let questions: QuizItem[] = [];
        if (parsed > 0) questions = usable((await backend.makeQuiz({ map, files, seed, attempt })).questions);
        if (questions.length === 0) questions = usable((pending?.questions ?? []).map((item) => reorderChoices(item, attempt)));
        if (questions.length === 0) return toolText({ quizId: null, note: NOTHING_TO_QUIZ });
        const id = deps.randomId();
        if (!QUIZ_ID_PATTERN.test(id)) throw new RangeError("bad quiz id");
        const opened = openQuiz(store, { id, nowMs: nowMs(), questions, pendingId: pending?.id ?? null, attempt });
        store = opened.store;
        return toolText({
          quizId: id,
          questionCount: questions.length,
          summary: parsed > 0 ? formatMapSummary(map) : [],
          question: opened.first,
          how: HOW,
        });
      }),
    );

  /** Scores a finished quiz and saves it once. Never throws for a save problem: `saved: false` and a fixed note. */
  async function finish(finished: McpQuiz): Promise<Record<string, unknown>> {
    const gate = await readGate(root);
    const summary = finishSession(finished.session, { mode: gate.mode, passMark: gate.passMark });
    const now = deps.now();
    const record = {
      quizId: finished.pendingId,
      summary,
      session: finished.session,
      today: localDate(now),
      at: now.toISOString(),
      source: "offline" as const,
    };
    const holder: { applied?: QuizApply } = {};
    let saved = false;
    let note: string | undefined;
    const read = await readState(root);
    if (!read.ok) {
      note = "state-invalid";
    } else {
      try {
        const outcome = await saveWithRetry(
          root,
          read,
          (state) => {
            holder.applied = applyQuizResult(state, record);
            return holder.applied.state;
          },
          deps.fs,
        );
        if (outcome === "written") saved = true;
        else note = "changed during the quiz";
      } catch (error) {
        note = `could not write ${STATE_PATH}: ${toPlainText(errorCode(error), { maxChars: 40 })}`;
      }
    }
    const applied = saved ? holder.applied : undefined;
    const dates = (applied?.added ?? []).map((key) => applied?.state.cards[key]?.dueAt).filter((date): date is string => date !== undefined);
    const firstReview = dates.length === 0 ? null : dates.reduce((a, b) => (a < b ? a : b));
    const cards = { added: applied?.added.length ?? 0, notAdded: applied?.notAdded ?? 0 };
    return {
      score: Math.round(summary.result.score * 100),
      passMark: Math.round(summary.passMark * 100),
      gateLine: formatQuizResult(summary, cards)[1] ?? "",
      missedConcepts: summary.result.missedConcepts.map((concept) => toPlainText(concept)),
      cardsAdded: cards.added,
      cardsNotAdded: cards.notAdded,
      firstReview,
      saved,
      ...(note === undefined ? {} : { note }),
    };
  }

  /** The keyword grade for an explain answer to the current question; undefined when the call needs none (the pure function then checks it). */
  async function gradeIfExplain(quiz: McpQuiz | undefined, input: AnswerInput): Promise<Grade | undefined> {
    const current = quiz === undefined ? undefined : currentQuestion(quiz.session);
    if (quiz === undefined || current?.kind !== "explain") return undefined;
    if (input.questionId !== shownQuestionId(quiz.session.outcomes.length + 1)) return undefined;
    if (input.text === undefined || input.choiceNumber !== undefined || input.choiceText !== undefined) return undefined;
    // A blank answer scores 0 without a backend call (changed Dec 2 after manual test).
    if (isBlankAnswer(input.text)) return { score: 0, feedback: BLANK_ANSWER_FEEDBACK };
    const graded = await backend.grade(current, input.text);
    return { score: graded.score, feedback: graded.feedback };
  }

  const submit = (rawInput: unknown): Promise<ToolReply> =>
    serial(() =>
      run("submit_answer", async () => {
        const parsedInput = SubmitAnswerInputSchema.safeParse(rawInput);
        if (!parsedInput.success) return mcpError("invalid-input");
        const input = parsedInput.data;
        const at = nowMs();
        store = pruneStore(store, at);
        const grade = await gradeIfExplain(findQuiz(store, input.quizId), input);
        const result = submitAnswer(store, { ...input, ...(grade === undefined ? {} : { grade }) }, at);
        if (result.type === "error") return mcpError(result.code, result.currentId);
        // The store changes only after the finish step returned, so a throw there leaves the quiz at its last question for a retry.
        const final = result.finished === undefined ? undefined : await finish(result.finished);
        store = result.store;
        const shown = { quizId: input.quizId, questionId: input.questionId, result: result.reveal, next: result.next };
        return toolText(final === undefined ? shown : { ...shown, final });
      }),
    );
  return { getProjectContext, getDueReviews, getDecisions, startQuiz, submitAnswer: submit };
}
