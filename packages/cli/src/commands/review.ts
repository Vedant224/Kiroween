// `seance review`: asks the review cards that are due again (the stored question with reshuffled choices), grades explain cards
// (AI when the user has keys and no --offline, else keywords) and moves each card on with SM-2. Writes `.seance/state.json` once.
import { resolve } from "node:path";
import { readChainConfig } from "@seance/ai";
import { STATE_PATH, applyReviewResult, dueCards, nextDueDate, parseApiUrl, pickQuizSource, qualityFor, reorderChoices, toPlainText } from "@seance/core";
import type { ReviewOutcome, SeanceState } from "@seance/core";
import { DEFAULT_API_URL, createHostedApi, type HostedApi } from "../hosted-api.js";
import { askSendAnswers } from "../hosted-consent.js";
import { errorCode, resolveRoot } from "../init-fs.js";
import { PromptCancelled } from "../prompter.js";
import { createBackend } from "../quiz-backend.js";
import { readState, saveWithRetry } from "../quiz-io.js";
import { askQuestion, isDirectory, localDate, plural } from "../quiz-ui.js";
import type { QuizDeps, QuizOptions } from "./quiz.js";

export type ReviewOptions = QuizOptions;

/** Runs `seance review`. Returns the exit code and never calls `process.exit`. */
export async function runReview(options: ReviewOptions, deps: QuizDeps): Promise<number> {
  try {
    return await reviewFlow(options, deps);
  } catch (error) {
    if (error instanceof PromptCancelled) {
      deps.out("review cancelled, nothing saved");
      return 130;
    }
    throw error;
  }
}

function say(deps: QuizDeps, text: string): void {
  deps.out(`seance review: ${text}`);
}

async function reviewFlow(options: ReviewOptions, deps: QuizDeps): Promise<number> {
  // 1. The folder and the state.
  const dir = resolve(deps.cwd, options.dir ?? ".");
  if (!(await isDirectory(dir))) {
    say(deps, "--dir is not a folder");
    return 1;
  }
  const root = await resolveRoot(dir);
  const read = await readState(root);
  if (!read.ok) {
    say(deps, `${STATE_PATH} is invalid; fix or delete it`);
    return 1;
  }
  // 2. What is due.
  const today = localDate(deps.now());
  const { due, invalid } = dueCards(read.state.cards, today);
  const skipped = `${invalid} ${plural(invalid, "card", "cards")} skipped (invalid in ${STATE_PATH})`;
  if (due.length === 0) {
    const next = nextDueDate(read.state.cards);
    say(deps, next === undefined ? "no review cards yet; run seance quiz" : `nothing due today; next review ${next}`);
    if (invalid > 0) say(deps, skipped);
    return 0;
  }
  if (!deps.isTTY) {
    deps.out(`seance review needs a terminal; ${due.length} ${plural(due.length, "card is", "cards are")} due`);
    return 1;
  }
  // 3. The backend (grading only).
  const config = readChainConfig(deps.env);
  const apiUrl = parseApiUrl(deps.env.SEANCE_API_URL ?? DEFAULT_API_URL);
  let source = pickQuizSource({ offline: options.offline === true, providerCount: config.providers.length, ...(apiUrl === undefined ? {} : { hostedUrl: apiUrl }) });
  let hosted: HostedApi | undefined;
  if (source === "hosted" && apiUrl !== undefined) {
    hosted = createHostedApi(apiUrl, deps.fetch === undefined ? {} : { fetch: deps.fetch });
    // Only explain cards are graded by the API. The question is asked once, and only when there is something to grade (D1).
    const needsGrading = due.some((entry) => entry.card.question.kind === "explain");
    if (!needsGrading || !(await askSendAnswers(deps.prompter, hosted.host))) source = "structural";
  }
  const backend = createBackend(source, {
    config,
    ...(deps.clientFactory === undefined ? {} : { clientFactory: deps.clientFactory }),
    ...(hosted === undefined ? {} : { hosted }),
    warn: (line) => say(deps, toPlainText(line)),
  });
  let noticePrinted = false;
  const notice = (): void => {
    if (!backend.sendsCode || noticePrinted) return;
    noticePrinted = true;
    say(deps, toPlainText(`sending your answers to ${backend.destination} for grading; use --offline to grade by keywords`));
  };
  // 4. Ask.
  const ask = { prompter: deps.prompter, out: deps.out, backend };
  const reviews: ReviewOutcome[] = [];
  for (const [index, entry] of due.entries()) {
    const question = reorderChoices(entry.card.question, entry.card.reviews + 1);
    const label = `Card ${index + 1}/${due.length} (added ${entry.card.addedAt})`;
    reviews.push({ key: entry.key, outcome: await askQuestion(ask, question, label, notice) });
  }
  // 5. One write. saveWithRetry may call the callback twice (on a retry); the last call is the one that is written, so `holder` keeps the last result.
  const holder: { state?: SeanceState } = {};
  try {
    const outcome = await saveWithRetry(
      root,
      read,
      (state) => {
        holder.state = applyReviewResult(state, reviews, today);
        return holder.state;
      },
      deps.fs,
    );
    if (outcome === "conflict") {
      say(deps, `${STATE_PATH} changed during the review; results not saved`);
      return 1;
    }
  } catch (error) {
    say(deps, `could not write ${STATE_PATH}: ${errorCode(error)}`);
    return 1;
  }
  const after = holder.state;
  const remembered = reviews.filter((review) => qualityFor(review.outcome) >= 3).length;
  const again = reviews.length - remembered;
  const next = after === undefined ? undefined : nextDueDate(after.cards);
  deps.out(`Reviewed ${reviews.length} ${plural(reviews.length, "card", "cards")}: ${remembered} remembered, ${again} again tomorrow. Next review ${next ?? "not scheduled"}.`);
  if (invalid > 0) say(deps, skipped);
  return 0;
}
