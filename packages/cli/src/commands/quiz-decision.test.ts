// Tests for the decision question of `seance quiz` and `seance review` (Task 13, seance-quiz 11.1-11.7; Q14-Q18 of the design):
// temporary folders, a scripted Prompter, a fake AI provider and a fake fetch. No network, no terminal.
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DECISIONS_TEMPLATE, buildStructureMap, cardKey, decisionPromptText, generateStructuralQuestions, latestDecision, parseDecisionLog, renderDecisionEntry } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { FAKE_KEY_ENV, fakeAi, fixtureSources, makeTempDir, scriptedPrompter, validAiQuestions, writeFiles, type Asked } from "../test-support/quiz-fixtures.js";
import { runQuiz, type QuizOptions } from "./quiz.js";
import { runReview } from "./review.js";

const NOW = new Date(2026, 10, 30, 10, 0, 0);
const STATE = ".seance/state.json";
const PENDING_ID = "sync-0000002a";
const NOTICE_EXTRA = " and the latest DECISIONS.md entry";
const GOOD_ANSWER = "It creates a UserService, passes the id to findUser and returns the result of findUser";
const RIGHT = "Edited files are never overwritten";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const FIRST = { date: "2026-11-29", task: "4", title: "First entry", fields: { built: "alpha thing", stuck: "none", options: "x; y", chose: "alphachoice", why: "alphareason", openQuestions: "none" } };
const SECOND = {
  date: "2026-11-30",
  task: "5",
  title: "Second entry",
  fields: { built: "a manifest", stuck: "none", options: "git history; a hash manifest", chose: "hash manifest", why: "edited files must never be overwritten", openQuestions: "none" },
};
const LOG = `${DECISIONS_TEMPLATE}\n${renderDecisionEntry(FIRST)}\n${renderDecisionEntry(SECOND)}`;
const latest = latestDecision(parseDecisionLog(LOG));
const SECOND_TEXT = latest === undefined ? "" : decisionPromptText(latest);

const decisionQuestion = {
  kind: "mcq",
  concept: "decision",
  prompt: "Why was the hash manifest chosen?",
  choices: [RIGHT, "It is faster", "Git needs it"],
  answer: RIGHT,
  refs: ["manifest"],
  source: { path: "DECISIONS.md" },
};
/** 2 code mcq + 1 grounded decision mcq + what-if + explain. */
function replyWithDecision(): string {
  const q = validAiQuestions();
  return JSON.stringify({ questions: [decisionQuestion, q[1], q[2], q[3], q[4]] });
}

async function makeProject(extra: Record<string, string | Buffer> = {}): Promise<string> {
  const dir = await makeTempDir();
  dirs.push(dir);
  const sources = fixtureSources();
  const map = buildStructureMap(Object.entries(sources).map(([path, content]) => ({ path, content })));
  const questions = generateStructuralQuestions(map, { count: 5, seed: 0x2a, attempt: 0 }).map((q) => ({ ...q, origin: "structural" }));
  const pendingQuiz = { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: Object.keys(sources).sort(), questions };
  await writeFiles(dir, sources);
  await writeFiles(dir, { [STATE]: JSON.stringify({ schemaVersion: 1, lastSync: { at: "2026-11-29T08:00:00.000Z", commit: null, files: {} }, pendingQuiz, cards: {} }, null, 2) + "\n" });
  for (const [path, content] of Object.entries(extra)) {
    if (typeof content === "string") await writeFiles(dir, { [path]: content });
    else await writeFile(join(dir, path), content);
  }
  return dir;
}

interface RunOptions {
  options?: QuizOptions;
  env?: Record<string, string>;
  ai?: ReturnType<typeof fakeAi>;
  fetch?: typeof fetch;
  decide?: (asked: Asked, index: number) => string;
}
/** Answers an AI quiz made from the replies above: the right choice by its text; `wrong` prompts get a wrong choice. */
function answerAll(wrong: string[] = []): (asked: Asked) => string {
  return (asked) => {
    if (asked.id.startsWith("consent:")) return "yes";
    if (asked.kind === "text") return GOOD_ANSWER;
    const known = [decisionQuestion, ...validAiQuestions()].find((q) => asked.message.includes(String(q["prompt"])));
    if (known === undefined || known["kind"] === "explain") return "0";
    const right = asked.choices.indexOf(String(known["answer"]));
    return String(wrong.some((prompt) => asked.message.includes(prompt)) ? (right + 1) % asked.choices.length : right);
  };
}
async function run(dir: string, opts: RunOptions = {}) {
  const { prompter, asked } = scriptedPrompter((entry, index) => (opts.decide ?? answerAll())(entry, index));
  const lines: string[] = [];
  const code = await runQuiz(
    { dir, ...opts.options },
    {
      cwd: process.cwd(),
      out: (line) => lines.push(line),
      prompter,
      isTTY: true,
      now: () => NOW,
      env: opts.env ?? {},
      defaultApiUrl: null, // tests never use the real default URL
      ...(opts.ai === undefined ? {} : { clientFactory: opts.ai.factory }),
      ...(opts.fetch === undefined ? {} : { fetch: opts.fetch }),
    },
  );
  return { code, lines, asked };
}
const readJson = async (dir: string): Promise<Record<string, any>> => JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, any>;
const kbOf = (): string => (Object.values(fixtureSources()).reduce((sum, text) => sum + Buffer.byteLength(text), 0) / 1024).toFixed(1);

describe("Q14: local AI quiz with a decision", () => {
  it("names DECISIONS.md in the notice, sends only the latest entry, asks the decision question and makes a decision card when it is missed", async () => {
    const ai = fakeAi({ quizReply: replyWithDecision(), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const dir = await makeProject({ "DECISIONS.md": LOG });
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: answerAll(["Why was the hash manifest chosen?"]) });
    expect(result.code).toBe(0);
    expect(result.lines).toContain(`seance quiz: sending code from 4 files (${kbOf()} KB)${NOTICE_EXTRA} to your AI providers (gemini); use --offline to keep it local`);
    const quizCall = ai.calls.find((call) => call.kind === "quiz");
    expect(quizCall?.text).toContain("## Latest decision (DECISIONS.md)");
    expect(quizCall?.text).toContain(SECOND_TEXT);
    expect(quizCall?.text).not.toContain("alphachoice");
    expect(quizCall?.text).not.toContain("First entry");
    const asked = result.asked.find((entry) => entry.message.includes("[decision] DECISIONS.md"));
    expect(asked?.message).toContain("Why was the hash manifest chosen?");
    expect(result.lines).toContain(`Not quite. The answer is: ${RIGHT}`);
    const state = await readJson(dir);
    const keys = Object.keys(state["cards"]);
    expect(keys.filter((key) => key.startsWith("decision:"))).toHaveLength(1);
    const card = state["cards"][keys.find((key) => key.startsWith("decision:")) ?? ""];
    expect(card).toMatchObject({ concept: "decision", question: { source: { path: "DECISIONS.md" } } });
  });
  it("a right answer to the decision question adds no card", async () => {
    const ai = fakeAi({ quizReply: replyWithDecision(), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const dir = await makeProject({ "DECISIONS.md": LOG });
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai });
    expect(result.code).toBe(0);
    expect(Object.keys((await readJson(dir))["cards"])).toEqual([]);
  });
  it("keeps the quiz at 5 questions with one decision question", async () => {
    const ai = fakeAi({ quizReply: replyWithDecision(), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const dir = await makeProject({ "DECISIONS.md": LOG });
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai });
    expect(result.asked).toHaveLength(5);
    expect(result.asked.filter((entry) => entry.message.includes("[decision]"))).toHaveLength(1);
  });
});

describe("Q15: --offline never reads or sends DECISIONS.md", () => {
  it("gives the same output and state with and without DECISIONS.md", async () => {
    const withLog = await run(await makeProject({ "DECISIONS.md": LOG }), { options: { offline: true }, env: { ...FAKE_KEY_ENV }, decide: () => "0" });
    const without = await run(await makeProject(), { options: { offline: true }, env: { ...FAKE_KEY_ENV }, decide: () => "0" });
    expect(withLog.lines).toEqual(without.lines);
    expect(withLog.asked.map((entry) => entry.message)).toEqual(without.asked.map((entry) => entry.message));
    expect(withLog.lines.some((line) => line.includes("DECISIONS.md"))).toBe(false);
  });
  it("the state is byte-identical too", async () => {
    const dirWith = await makeProject({ "DECISIONS.md": LOG });
    const dirWithout = await makeProject();
    await run(dirWith, { options: { offline: true }, decide: () => "0" });
    await run(dirWithout, { options: { offline: true }, decide: () => "0" });
    expect(await readFile(join(dirWith, STATE), "utf8")).toBe(await readFile(join(dirWithout, STATE), "utf8"));
  });
  it("without keys (structural source) DECISIONS.md is not read either", async () => {
    const result = await run(await makeProject({ "DECISIONS.md": LOG }), { env: {}, decide: () => "0" });
    expect(result.lines.some((line) => line.includes("DECISIONS.md"))).toBe(false);
    expect(result.asked.some((entry) => entry.message.includes("[decision]"))).toBe(false);
  });
});

describe("Q16: no usable decision means today's notice and prompt", () => {
  const withoutDecision = async () => {
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const result = await run(await makeProject(), { env: { ...FAKE_KEY_ENV }, ai });
    return { notice: result.lines.find((line) => line.startsWith("seance quiz: sending code")), prompt: ai.calls.find((call) => call.kind === "quiz")?.text };
  };
  const cases: [string, string | Buffer | undefined][] = [
    ["missing", undefined],
    ["the template only", DECISIONS_TEMPLATE],
    ["an entry without Why", `${DECISIONS_TEMPLATE}\n## 2026-11-30 Task 5: t\n- Built: a\n- Chose: hash manifest\n`],
    ["an entry with Why none", `${DECISIONS_TEMPLATE}\n## 2026-11-30 Task 5: t\n- Chose: hash manifest\n- Why: none\n`],
    ["a Latin-1 file", Buffer.from(`${LOG}\n# D\xE9cisions\n`, "latin1")],
    ["a file over 256 KB", `${LOG}\n${"x".repeat(262_200)}`],
  ];
  for (const [name, content] of cases) {
    it(`${name}: the notice and the messages are the same as without a decision`, async () => {
      const base = await withoutDecision();
      const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
      const dir = await makeProject(content === undefined ? {} : { "DECISIONS.md": content });
      const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai });
      expect(result.lines.find((line) => line.startsWith("seance quiz: sending code"))).toBe(base.notice);
      const prompt = ai.calls.find((call) => call.kind === "quiz")?.text;
      expect(prompt).toBe(base.prompt);
      expect(prompt).not.toContain("Latest decision");
      expect(result.lines.some((line) => line.includes("DECISIONS.md"))).toBe(false);
    });
  }
  it("only the latest entry counts: an older entry with a choice is not used when the latest has none", async () => {
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const dir = await makeProject({ "DECISIONS.md": `${LOG}\n## 2026-12-01 Task 6: newest\n- Built: only this\n` });
    await run(dir, { env: { ...FAKE_KEY_ENV }, ai });
    expect(ai.calls.find((call) => call.kind === "quiz")?.text).not.toContain("Latest decision");
  });
});

describe("Q17: hosted API with a decision", () => {
  interface Net {
    fetch: typeof fetch;
    calls: { path: string; body: any }[];
  }
  function fakeNet(reply: () => unknown): Net {
    const net: Net = {
      calls: [],
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        net.calls.push({ path, body: JSON.parse(String(init?.body)) });
        if (path === "/api/quiz") return new Response(JSON.stringify(reply()));
        return new Response(JSON.stringify({ score: 1, feedback: "Good.", rough: false, servedBy: "gemini", model: "m" }));
      },
    };
    return net;
  }
  /** A hosted reply with one decision item (already a finished quiz item) and four items about files. */
  function hostedReply(): unknown {
    const files = Object.entries(fixtureSources()).map(([path, content]) => ({ path, content }));
    const map = buildStructureMap(files);
    const structural = generateStructuralQuestions(map, { count: 5, seed: 0x2a, attempt: 0 }).map((q) => ({ ...q, origin: "structural" }));
    const decisionItem = { id: "ai:mcq:0", kind: "mcq", concept: "decision", prompt: decisionQuestion.prompt, source: { path: "DECISIONS.md", line: 20 }, origin: "ai", choices: decisionQuestion.choices, answerIndex: 0 };
    return { questions: [decisionItem, ...structural.slice(0, 4)], servedBy: "gemini", model: "m" };
  }
  const URL_ENV = { SEANCE_API_URL: "https://api.test" };

  it("names the entry in the consent question and the notice, and sends decision with the files on Yes; the decision question is asked", async () => {
    const net = fakeNet(hostedReply);
    const dir = await makeProject({ "DECISIONS.md": LOG });
    const result = await run(dir, { env: URL_ENV, fetch: net.fetch, decide: (asked) => (asked.id.startsWith("consent:") ? "yes" : asked.kind === "text" ? GOOD_ANSWER : "0") });
    expect(result.asked[0]?.message).toBe(`Send 4 files (${kbOf()} KB)${NOTICE_EXTRA} to the Seance API (api.test) for AI questions? It passes them to Gemini, NVIDIA or OpenRouter.`);
    expect(result.lines).toContain(`seance quiz: sending code from 4 files (${kbOf()} KB)${NOTICE_EXTRA} to the Seance API (api.test); use --offline to keep it local`);
    const post = net.calls.find((call) => call.path === "/api/quiz");
    expect(post?.body.decision).toBe(SECOND_TEXT);
    expect(Object.keys(post?.body ?? {}).sort()).toEqual(["attempt", "decision", "files", "seed"]);
    expect(result.asked.some((entry) => entry.message.includes("[decision] DECISIONS.md"))).toBe(true);
  });
  it("No sends nothing, reads no decision into the questions and asks only structural questions", async () => {
    const net = fakeNet(hostedReply);
    const dir = await makeProject({ "DECISIONS.md": LOG });
    const result = await run(dir, { env: URL_ENV, fetch: net.fetch, decide: (asked) => (asked.id.startsWith("consent:") ? "no" : "0") });
    expect(net.calls).toHaveLength(0);
    expect(result.lines.some((line) => line.includes("sending"))).toBe(false);
    expect(result.asked.some((entry) => entry.message.includes("[decision]"))).toBe(false);
  });
  it("without a usable decision the consent question and the body are as before, and a DECISIONS.md question in the reply is dropped", async () => {
    const net = fakeNet(hostedReply);
    const dir = await makeProject();
    const result = await run(dir, { env: URL_ENV, fetch: net.fetch, decide: (asked) => (asked.id.startsWith("consent:") ? "yes" : asked.kind === "text" ? GOOD_ANSWER : "0") });
    expect(result.asked[0]?.message).toBe(`Send 4 files (${kbOf()} KB) to the Seance API (api.test) for AI questions? It passes them to Gemini, NVIDIA or OpenRouter.`);
    expect(Object.keys(net.calls.find((call) => call.path === "/api/quiz")?.body ?? {}).sort()).toEqual(["attempt", "files", "seed"]);
    expect(result.asked.some((entry) => entry.message.includes("[decision]"))).toBe(false);
  });
});

describe("Q18: seance review of a decision card", () => {
  it("asks the stored question with reshuffled choices and makes no AI call", async () => {
    const item: QuizItem = {
      id: "ai:mcq:0",
      kind: "mcq",
      concept: "decision",
      prompt: decisionQuestion.prompt,
      source: { path: "DECISIONS.md", line: 20 },
      origin: "ai",
      choices: [RIGHT, "It is faster", "Git needs it"],
      answerIndex: 0,
    };
    const key = cardKey(item);
    expect(key.startsWith("decision:")).toBe(true);
    const dir = await makeTempDir("seance-review-decision-");
    dirs.push(dir);
    const card = { ease: 1.96, interval: 1, repetitions: 0, dueAt: "2026-11-29", concept: "decision", question: item, addedAt: "2026-11-20", reviews: 0 };
    await writeFiles(dir, { [STATE]: JSON.stringify({ schemaVersion: 1, cards: { [key]: card } }, null, 2) + "\n" });
    const ai = fakeAi({});
    const { prompter, asked } = scriptedPrompter((entry) => String(entry.choices.indexOf(RIGHT)));
    const lines: string[] = [];
    const code = await runReview({ dir }, { cwd: process.cwd(), out: (line) => lines.push(line), prompter, isTTY: true, now: () => NOW, env: { ...FAKE_KEY_ENV }, clientFactory: ai.factory });
    expect(code).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.message).toContain("[decision] DECISIONS.md");
    expect([...(asked[0]?.choices ?? [])].sort()).toEqual([RIGHT, "Git needs it", "It is faster"].sort());
    expect(lines).toContain("Correct.");
    expect(ai.clients).toBe(0);
    const saved = (await readJson(dir))["cards"][key];
    expect(saved).toMatchObject({ reviews: 1, repetitions: 1 });
  });
});
