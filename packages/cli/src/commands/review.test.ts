// Integration tests for `seance review` (R1-R5 of the design plus the no-terminal case): temporary folders, a scripted
// Prompter and a fake AI provider. No network, no terminal.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cardKey } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { CANCEL, FAKE_KEY_ENV, fakeAi, makeTempDir, scriptedPrompter, writeFiles, type Asked, type FakeAi } from "../test-support/quiz-fixtures.js";
import { runReview } from "./review.js";
import type { QuizOptions } from "./quiz.js";

const NOW = new Date(2026, 10, 30, 10, 0, 0); // local time: 2026-11-30
const STATE = ".seance/state.json";
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function mcq(id: string, concept: QuizItem["concept"], prompt: string): QuizItem {
  return { id, concept, kind: "mcq", prompt, source: { path: "src/a.ts", line: 1 }, origin: "structural", choices: ["alpha", "beta", "gamma"], answerIndex: 1 };
}
const explain: QuizItem = {
  id: "e1",
  concept: "data-flow",
  kind: "explain",
  prompt: "Explain what loadUser does.",
  source: { path: "src/user-service.ts", line: 13 },
  origin: "ai",
  rubric: { keyPoints: ["creates a UserService", "passes the id to findUser", "returns the result of findUser"] },
};
const A = mcq("a", "exports", "Which file exports A?");
const B = mcq("b", "imports", "Which file imports B?");
const C = mcq("c", "classes", "Which class is C?");

function cardOf(question: QuizItem, dueAt: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ease: 1.96, interval: 1, repetitions: 0, dueAt, concept: question.concept, question, addedAt: "2026-11-20", reviews: 0, ...extra };
}
async function makeProject(cards: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<string> {
  const dir = await makeTempDir("seance-review-test-");
  dirs.push(dir);
  await writeFiles(dir, { [STATE]: JSON.stringify({ schemaVersion: 1, cards, ...extra }, null, 2) + "\n" });
  return dir;
}
const readText = (dir: string): Promise<string> => readFile(join(dir, STATE), "utf8");
async function readCards(dir: string): Promise<Record<string, any>> {
  return (JSON.parse(await readText(dir)) as { cards: Record<string, any> }).cards;
}

interface RunOptions {
  options?: QuizOptions;
  env?: Record<string, string>;
  isTTY?: boolean;
  ai?: FakeAi;
  decide?: (asked: Asked, index: number) => string | typeof CANCEL;
}
async function run(dir: string, opts: RunOptions = {}) {
  const { prompter, asked } = scriptedPrompter(opts.decide ?? (() => "0"));
  const lines: string[] = [];
  const code = await runReview(
    { dir, ...opts.options },
    {
      cwd: process.cwd(),
      out: (line) => lines.push(line),
      prompter,
      isTTY: opts.isTTY ?? true,
      now: () => NOW,
      env: opts.env ?? {},
      defaultApiUrl: null, // tests never use the real default URL
      ...(opts.ai === undefined ? {} : { clientFactory: opts.ai.factory }),
    },
  );
  return { code, lines, asked };
}
/** Picks the right choice (by its text) for the MCQs above, or a wrong one for the prompts in `wrong`. */
function answerMcq(wrong: string[] = []): (asked: Asked) => string {
  return (asked) => {
    if (asked.kind === "text") return "";
    const right = asked.choices.indexOf("beta");
    return String(wrong.some((prompt) => asked.message.includes(prompt)) ? (right + 1) % asked.choices.length : right);
  };
}

describe("R1: review due cards", () => {
  it("updates the due cards, leaves the other alone and prints the summary", async () => {
    const dir = await makeProject({ [cardKey(A)]: cardOf(A, "2026-11-29"), [cardKey(B)]: cardOf(B, "2026-11-30"), [cardKey(C)]: cardOf(C, "2026-12-05") });
    const before = await readCards(dir);
    const result = await run(dir, { decide: answerMcq([B.prompt]) });
    expect(result.code).toBe(0);
    expect(result.asked).toHaveLength(2);
    expect(result.asked[0]?.message).toContain("Card 1/2 (added 2026-11-20) [exports] src/a.ts");
    expect(result.lines).toContain("Correct.");
    expect(result.lines).toContain("Not quite. The answer is: beta");
    const cards = await readCards(dir);
    expect(cards[cardKey(A)]).toMatchObject({ ease: 1.96, interval: 1, repetitions: 1, dueAt: "2026-12-01", reviews: 1, concept: "exports" });
    expect(cards[cardKey(B)]).toMatchObject({ ease: 1.42, interval: 1, repetitions: 0, dueAt: "2026-12-01", reviews: 1 });
    expect(cards[cardKey(C)]).toEqual(before[cardKey(C)]);
    expect(result.lines.at(-1)).toBe("Reviewed 2 cards: 1 remembered, 1 again tomorrow. Next review 2026-12-01.");
  });

  it("shows the stored question with reshuffled choices (reviews + 1)", async () => {
    const orders = new Set<string>();
    for (let reviews = 0; reviews < 6; reviews += 1) {
      const project = await makeProject({ [cardKey(A)]: cardOf(A, "2026-11-29", { reviews }) });
      const result = await run(project, { decide: answerMcq() });
      orders.add(result.asked[0]?.choices.join("|") ?? "");
    }
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("R2: nothing due", () => {
  it("says when the next review is, without a terminal and without writing", async () => {
    const dir = await makeProject({ [cardKey(A)]: cardOf(A, "2026-12-03") });
    const before = await readText(dir);
    const result = await run(dir, { isTTY: false });
    expect(result.code).toBe(0);
    expect(result.lines).toEqual(["seance review: nothing due today; next review 2026-12-03"]);
    expect(await readText(dir)).toBe(before);
  });
  it("says so when there are no cards", async () => {
    const result = await run(await makeProject({}), { isTTY: false });
    expect(result.code).toBe(0);
    expect(result.lines).toEqual(["seance review: no review cards yet; run seance quiz"]);
  });
  it("needs a terminal when cards are due", async () => {
    const dir = await makeProject({ [cardKey(A)]: cardOf(A, "2026-11-29"), [cardKey(B)]: cardOf(B, "2026-11-29") });
    const before = await readText(dir);
    const result = await run(dir, { isTTY: false });
    expect(result.code).toBe(1);
    expect(result.lines).toEqual(["seance review needs a terminal; 2 cards are due"]);
    expect(result.asked).toEqual([]);
    expect(await readText(dir)).toBe(before);
  });
});

describe("R3: invalid cards", () => {
  it("skips a card without a question, counts it and keeps it as it was", async () => {
    const plain = { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-11-01", extra: "keep" };
    const dir = await makeProject({ plain, [cardKey(A)]: cardOf(A, "2026-11-29") });
    const result = await run(dir, { decide: answerMcq() });
    expect(result.asked).toHaveLength(1);
    expect(result.lines).toContain("seance review: 1 card skipped (invalid in .seance/state.json)");
    expect((await readCards(dir))["plain"]).toEqual(plain);
  });
  it("reports an invalid state file", async () => {
    const dir = await makeProject({});
    await rm(join(dir, STATE));
    await writeFiles(dir, { [STATE]: "{" });
    const result = await run(dir);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual(["seance review: .seance/state.json is invalid; fix or delete it"]);
  });
});

describe("R4: Ctrl+C", () => {
  it("exits 130 and leaves the state unchanged", async () => {
    const dir = await makeProject({ [cardKey(A)]: cardOf(A, "2026-11-29"), [cardKey(B)]: cardOf(B, "2026-11-29") });
    const before = await readText(dir);
    const result = await run(dir, { decide: (_asked, index) => (index === 1 ? CANCEL : "0") });
    expect(result.code).toBe(130);
    expect(result.lines.at(-1)).toBe("review cancelled, nothing saved");
    expect(await readText(dir)).toBe(before);
  });
});

describe("R5: grading explain cards", () => {
  const GOOD = "It creates a UserService, passes the id to findUser and returns the result of findUser";
  it("grades by keywords with --offline and never builds a client", async () => {
    const dir = await makeProject({ [cardKey(explain)]: cardOf(explain, "2026-11-29") });
    const ai = fakeAi({ gradeReply: '{"covered":[0,1,2],"feedback":"x"}' });
    const result = await run(dir, { options: { offline: true }, env: { ...FAKE_KEY_ENV }, ai, decide: () => GOOD });
    expect(ai.clients).toBe(0);
    expect(result.lines).toContain("Explanation score: 100% (rough keyword match)");
    expect(result.lines.some((line) => line.includes("sending your answers"))).toBe(false);
    expect((await readCards(dir))[cardKey(explain)]).toMatchObject({ repetitions: 1, reviews: 1 });
  });
  it("prints the network notice once, before the first provider call, when keys are set", async () => {
    const order: string[] = [];
    const dir = await makeProject({ [cardKey(explain)]: cardOf(explain, "2026-11-29"), [cardKey(A)]: cardOf(A, "2026-11-29") });
    const ai = fakeAi({ gradeReply: '{"covered":[0,1,2],"feedback":"Good explanation."}' }, (kind) => order.push(`call:${kind}`));
    const lines: string[] = [];
    const { prompter } = scriptedPrompter((asked) => (asked.kind === "text" ? GOOD : "0"));
    const code = await runReview(
      { dir },
      { cwd: process.cwd(), out: (line) => { lines.push(line); order.push(`out:${line.slice(0, 30)}`); }, prompter, isTTY: true, now: () => NOW, env: { ...FAKE_KEY_ENV }, clientFactory: ai.factory },
    );
    expect(code).toBe(0);
    const notices = lines.filter((line) => line.includes("sending your answers"));
    expect(notices).toEqual(["seance review: sending your answers to your AI providers (gemini) for grading; use --offline to grade by keywords"]);
    expect(order.findIndex((e) => e.startsWith("out:seance review: sending your"))).toBeLessThan(order.indexOf("call:grade"));
    expect(ai.calls.map((c) => c.kind)).toEqual(["grade"]);
    expect(lines).toContain("Explanation score: 100%");
  });
  // Changed Dec 2 after manual test: a blank answer scored 0 only after the "sending your answers" notice and a provider call.
  it("scores a blank explain answer 0 with no notice, no provider call and no client", async () => {
    for (const blank of ["", "   ", "\n \t"]) {
      const dir = await makeProject({ [cardKey(explain)]: cardOf(explain, "2026-11-29") });
      const ai = fakeAi({ gradeReply: '{"covered":[0,1,2],"feedback":"x"}' });
      const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: () => blank });
      expect(result.code).toBe(0);
      expect(ai.clients).toBe(0);
      expect(ai.calls).toEqual([]);
      expect(result.lines).toContain("Explanation score: 0%");
      expect(result.lines).toContain("No answer was given.");
      expect(result.lines.some((line) => line.includes("sending your answers"))).toBe(false);
      expect((await readCards(dir))[cardKey(explain)]).toMatchObject({ repetitions: 0, reviews: 1 });
    }
  });
  it("never sends anything for a card that is a choice question", async () => {
    const dir = await makeProject({ [cardKey(A)]: cardOf(A, "2026-11-29") });
    const ai = fakeAi({});
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: answerMcq() });
    expect(ai.clients).toBe(0);
    expect(result.lines.some((line) => line.includes("sending"))).toBe(false);
  });
});
