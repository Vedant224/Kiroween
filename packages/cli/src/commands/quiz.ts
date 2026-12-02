// `seance quiz`: quizzes the developer on the latest change. Questions come from the pending quiz files (or git), through a
// QuizBackend (structural questions, or the user's own AI providers). The result is scored, gated, and missed questions become
// SM-2 review cards in `.seance/state.json`. Pure decisions are in @seance/core; this file reads files, prompts and writes once.
import { resolve } from "node:path";
import { readChainConfig, type ClientFactory } from "@seance/ai";
import {
  STATE_PATH,
  answerChoice,
  answerGraded,
  applyQuizResult,
  buildStructureMap,
  currentQuestion,
  decisionPromptText,
  fitQuizFiles,
  finishSession,
  formatMapSummary,
  formatQuizResult,
  isComplete,
  parseApiUrl,
  pickQuizSource,
  quizSeed,
  readProgress,
  reorderChoices,
  startSession,
  toPlainText,
} from "@seance/core";
import type { DecisionEntry, QuizApply, QuizItem, QuizSession } from "@seance/core";
import { createGitRunner, type GitRunner } from "../git.js";
import { apiUrlSetting, createHostedApi, type HostedApi } from "../hosted-api.js";
import { askSendCode } from "../hosted-consent.js";
import { errorCode, resolveRoot, type WriteOps } from "../init-fs.js";
import { PromptCancelled, type Prompter } from "../prompter.js";
import { createBackend } from "../quiz-backend.js";
import { readDecision, readGate, readState, saveWithRetry } from "../quiz-io.js";
import { choosePaths, readMap, usable } from "../quiz-input.js";
import { askQuestion, isDirectory, localDate, plural } from "../quiz-ui.js";

export interface QuizOptions {
  dir?: string;
  offline?: boolean;
}
export interface QuizDeps {
  cwd: string; // used to resolve a relative --dir
  out: (line: string) => void;
  prompter: Prompter;
  isTTY: boolean;
  now: () => Date;
  env: Readonly<Record<string, string | undefined>>; // process.env; the CLI never loads a .env file
  defaultApiUrl?: string | null; // tests: the API used when SEANCE_API_URL is not set; null = none, missing = DEFAULT_API_URL
  clientFactory?: ClientFactory; // tests: a fake provider
  fetch?: typeof fetch; // tests: a fake hosted API (the real fetch is used when this is missing)
  git?: GitRunner; // tests: a fake runner
  fs?: Partial<WriteOps>; // tests only: make a write fail at a chosen step
}

/** Runs `seance quiz`. Returns the exit code and never calls `process.exit`. */
export async function runQuiz(options: QuizOptions, deps: QuizDeps): Promise<number> {
  try {
    return await quizFlow(options, deps);
  } catch (error) {
    if (error instanceof PromptCancelled) {
      deps.out("quiz cancelled, nothing saved");
      return 130;
    }
    throw error;
  }
}

function say(deps: QuizDeps, text: string): void {
  deps.out(`seance quiz: ${text}`);
}

async function quizFlow(options: QuizOptions, deps: QuizDeps): Promise<number> {
  // 1. The folder.
  const dir = resolve(deps.cwd, options.dir ?? ".");
  if (!(await isDirectory(dir))) {
    say(deps, "--dir is not a folder");
    return 1;
  }
  const root = await resolveRoot(dir);
  // 2. The state and the gate.
  const read = await readState(root);
  if (!read.ok) {
    say(deps, `${STATE_PATH} is invalid; fix or delete it`);
    return 1;
  }
  const gate = await readGate(root);
  if (gate.warning !== undefined) say(deps, gate.warning);
  // 3. A terminal is needed to ask questions.
  if (!deps.isTTY) {
    deps.out("seance quiz needs a terminal (it asks questions)");
    return 1;
  }
  // 4-5. The files and the map.
  const pending = read.state.pendingQuiz;
  const paths = await choosePaths(deps.git ?? createGitRunner(root), pending?.files);
  if (paths === undefined) {
    say(deps, "no pending quiz; run seance sync after a change");
    return 0;
  }
  const { map, files, bytes } = await readMap(root, paths);
  const parsed = map.files.filter((file) => file.parsed).length;
  const stored = usable(pending?.questions ?? []);
  if (parsed === 0 && stored.length === 0) {
    say(deps, "nothing to quiz on (no readable JS or TS files)");
    return 0;
  }
  for (const line of formatMapSummary(map)) deps.out(line);
  // 6. The source and the backend. The hosted API (Task 8) is used only when there are no own keys, SEANCE_API_URL (or the default) is set,
  // and the user says yes to sending the code (D1); only the files that fit the API's 100 KB are sent, and the summary above shows them all.
  const config = readChainConfig(deps.env);
  const apiUrl = parseApiUrl(apiUrlSetting(deps.env, deps.defaultApiUrl));
  let source = pickQuizSource({ offline: options.offline === true, providerCount: config.providers.length, ...(apiUrl === undefined ? {} : { hostedUrl: apiUrl }) });
  const seed = quizSeed(pending, paths);
  const attempt = readProgress(pending).attempts;
  let sendFiles = files;
  let sendMap = map;
  let sendBytes = bytes;
  let hosted: HostedApi | undefined;
  // The latest DECISIONS.md entry is read only when code would leave the machine, before the question or the notice (Task 13, req 11.1, 11.4).
  let decision: DecisionEntry | undefined;
  if (parsed > 0 && (source === "hosted" || source === "local-ai")) decision = await readDecision(root);
  if (source === "hosted" && apiUrl !== undefined) {
    hosted = createHostedApi(apiUrl, deps.fetch === undefined ? {} : { fetch: deps.fetch });
    const fit = fitQuizFiles(files, { seed, attempt, ...(decision === undefined ? {} : { decision: decisionPromptText(decision) }) });
    if (parsed === 0) {
      source = "structural"; // no code to send: nothing goes to the API
    } else if (fit.files.length === 0) {
      say(deps, "no file fits the API's 100 KB limit; questions from the code structure");
      source = "structural";
      decision = undefined;
    } else {
      // The consent question shows what would be sent; the narrowed files and map are used only after a Yes (changed after review).
      const fitBytes = fit.files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0);
      if (await askSendCode(deps.prompter, hosted.host, fit.files.length, (fitBytes / 1024).toFixed(1), decision !== undefined)) {
        if (fit.dropped > 0) say(deps, `${fit.dropped} ${plural(fit.dropped, "file", "files")} left out (the API takes 100 KB)`);
        sendFiles = fit.files;
        sendMap = buildStructureMap(fit.files);
        sendBytes = fitBytes;
      } else {
        source = "structural"; // sends nothing; the structural quiz uses the full map and files
        decision = undefined;
      }
    }
  }
  const backend = createBackend(source, {
    config,
    ...(deps.clientFactory === undefined ? {} : { clientFactory: deps.clientFactory }),
    ...(hosted === undefined ? {} : { hosted }),
    warn: (line) => say(deps, toPlainText(line)),
  });
  // 7. The questions.
  // The answer-grading notice (changed after review): printed once before the first network grade call, unless the line below was printed.
  let noticePrinted = false;
  const notice = (): void => {
    if (!backend.sendsCode || noticePrinted) return;
    noticePrinted = true;
    say(deps, toPlainText(`sending your answers to ${backend.destination} for grading; use --offline to grade by keywords`));
  };
  let questions: QuizItem[] = [];
  if (parsed > 0) {
    if (backend.sendsCode) {
      const kb = (sendBytes / 1024).toFixed(1);
      noticePrinted = true; // this line also covers grading (open question 18)
      say(deps, toPlainText(`sending code from ${sendFiles.length} ${plural(sendFiles.length, "file", "files")} (${kb} KB)${decision === undefined ? "" : " and the latest DECISIONS.md entry"} to ${backend.destination}; use --offline to keep it local`));
    }
    const made = await backend.makeQuiz({ map: sendMap, files: sendFiles, seed, attempt, ...(decision === undefined ? {} : { decision }) });
    questions = usable(made.questions);
    if (backend.sendsCode && made.servedBy !== "structural") {
      deps.out(toPlainText(`Questions by ${made.servedBy}${made.model === undefined ? "" : ` (${made.model})`}`));
    } else {
      deps.out(`Questions from the code structure (${source === "offline" ? "offline" : "AI unavailable"})`);
    }
  }
  if (questions.length === 0) questions = usable(stored.map((item) => reorderChoices(item, attempt)));
  if (questions.length === 0) {
    say(deps, "nothing to quiz on (no readable JS or TS files)");
    return 0;
  }
  // 8. Ask.
  let session: QuizSession = startSession(questions);
  const ask = { prompter: deps.prompter, out: deps.out, backend };
  for (let item = currentQuestion(session); item !== undefined; item = currentQuestion(session)) {
    const outcome = await askQuestion(ask, item, `Question ${session.outcomes.length + 1}/${session.questions.length}`, notice);
    session = outcome.kind === "choice" ? answerChoice(session, outcome.choiceIndex).session : answerGraded(session, outcome.score, outcome.rough);
  }
  if (!isComplete(session)) throw new RangeError("the quiz did not finish");
  // 9. Score, gate and cards; one write. saveWithRetry may call the callback twice (on a retry); the last call is the one that is written, so `holder` keeps the last result.
  const summary = finishSession(session, { mode: gate.mode, passMark: gate.passMark });
  const now = deps.now();
  const record = { quizId: pending?.id ?? null, summary, session, today: localDate(now), at: now.toISOString(), source };
  const holder: { applied?: QuizApply } = {};
  try {
    const outcome = await saveWithRetry(
      root,
      read,
      (state) => {
        const result = applyQuizResult(state, record);
        holder.applied = result;
        return result.state;
      },
      deps.fs,
    );
    if (outcome === "conflict") {
      say(deps, `${STATE_PATH} changed during the quiz; results not saved`);
      return 1;
    }
  } catch (error) {
    say(deps, `could not write ${STATE_PATH}: ${errorCode(error)}`);
    return 1;
  }
  // 10. The result.
  const applied = holder.applied;
  const dates = (applied?.added ?? []).map((key) => applied?.state.cards[key]?.dueAt).filter((date): date is string => date !== undefined);
  const firstReview = dates.length === 0 ? undefined : dates.reduce((a, b) => (a < b ? a : b));
  const cards = { added: applied?.added.length ?? 0, notAdded: applied?.notAdded ?? 0, ...(firstReview === undefined ? {} : { firstReview }) };
  for (const line of formatQuizResult(summary, cards)) deps.out(line);
  return summary.gate.reason === "strict-below" ? 1 : 0;
}
