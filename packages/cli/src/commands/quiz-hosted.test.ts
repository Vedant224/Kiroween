// Tests for the hosted source of `seance quiz` and `seance review` (C3 and the review consent): scripted prompter, fake fetch.
// No network, no terminal. The Task 7 tests in quiz.test.ts and review.test.ts are not changed.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildStructureMap, cardKey, checkAiQuiz, generateStructuralQuestions } from "@seance/core";
import type { QuizItem } from "@seance/core";
import { CANCEL, FAKE_KEY_ENV, fakeAi, fixtureSources, makeTempDir, scriptedPrompter, validAiQuestions, writeFiles, type Asked } from "../test-support/quiz-fixtures.js";
import { runQuiz, type QuizOptions } from "./quiz.js";
import { runReview } from "./review.js";

const NOW = new Date(2026, 10, 30, 10, 0, 0);
const STATE = ".seance/state.json";
const GOOD_ANSWER = "It creates a UserService, passes the id to findUser and returns the result of findUser";
const URL_ENV = { SEANCE_API_URL: "https://api.test" };
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const files = Object.entries(fixtureSources()).map(([path, content]) => ({ path, content }));
const fixtureMap = buildStructureMap(files);
const kb = (files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0) / 1024).toFixed(1);
const checked = checkAiQuiz({ questions: validAiQuestions() }, fixtureMap, { seed: 0x2a, attempt: 0 });
const aiQuestions = checked.ok ? checked.value : [];

interface FakeNet {
  fetch: typeof fetch;
  calls: { path: string; origin: string; body: any }[];
}
/** A fake `fetch`: `/api/quiz` answers with AI questions, `/api/grade` with a grade; `override` can replace the answer. */
function fakeNet(override?: () => Response): FakeNet {
  const net: FakeNet = {
    calls: [],
    fetch: async (url, init) => {
      const { pathname: path, origin } = new URL(String(url));
      net.calls.push({ path, origin, body: JSON.parse(String(init?.body)) });
      if (override !== undefined) return override();
      if (path === "/api/quiz") return new Response(JSON.stringify({ questions: aiQuestions, servedBy: "gemini", model: "m" }));
      return new Response(JSON.stringify({ score: 1, feedback: "Good.", rough: false, servedBy: "gemini", model: "m" }));
    },
  };
  return net;
}

async function makeQuizProject(sources: Record<string, string> = fixtureSources()): Promise<string> {
  const dir = await makeTempDir();
  dirs.push(dir);
  const map = buildStructureMap(Object.entries(sources).map(([path, content]) => ({ path, content })));
  const questions = generateStructuralQuestions(map, { count: 5, seed: 0x2a, attempt: 0 }).map((q) => ({ ...q, origin: "structural" }));
  const pendingQuiz = { id: "sync-0000002a", createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: Object.keys(sources).sort(), questions };
  await writeFiles(dir, sources);
  await writeFiles(dir, { [STATE]: JSON.stringify({ schemaVersion: 1, lastSync: { at: "2026-11-29T08:00:00.000Z", commit: null, files: {} }, pendingQuiz, cards: {} }, null, 2) + "\n" });
  return dir;
}

interface RunOptions {
  options?: QuizOptions;
  env?: Record<string, string>;
  net?: FakeNet;
  ai?: ReturnType<typeof fakeAi>;
  consent?: "yes" | "no" | typeof CANCEL;
  realDefault?: boolean; // use DEFAULT_API_URL (no defaultApiUrl override)
}
async function runQuizWith(dir: string, opts: RunOptions) {
  const lines: string[] = [];
  const { prompter, asked } = scriptedPrompter((entry: Asked) => {
    if (entry.id.startsWith("consent:")) {
      lines.push("[consent asked]"); // a marker, so tests can check which lines come before or after the question
      return opts.consent ?? "yes";
    }
    return entry.kind === "text" ? GOOD_ANSWER : "0";
  });
  const code = await runQuiz(
    { dir, ...opts.options },
    {
      cwd: process.cwd(),
      out: (line) => lines.push(line),
      prompter,
      isTTY: true,
      now: () => NOW,
      env: opts.env ?? {},
      ...(opts.realDefault === true ? {} : { defaultApiUrl: null }), // only the DEFAULT_API_URL tests use the real default (the fake fetch still stops any network)
      ...(opts.net === undefined ? {} : { fetch: opts.net.fetch }),
      ...(opts.ai === undefined ? {} : { clientFactory: opts.ai.factory }),
    },
  );
  return { code, lines, asked };
}
const readState = async (dir: string): Promise<Record<string, any>> => JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, any>;

describe("C3: seance quiz with the hosted API", () => {
  it("asks the consent question, prints the notice and makes one quiz POST on Yes", async () => {
    const dir = await makeQuizProject();
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net });
    expect(result.asked[0]).toMatchObject({
      kind: "select",
      id: "consent:send-code",
      message: `Send 4 files (${kb} KB) to the Seance API (api.test) for AI questions? It passes them to Gemini, NVIDIA or OpenRouter.`,
      choices: ["Yes, send", "No, use questions from the code structure"],
      values: ["yes", "no"],
    });
    const notice = `seance quiz: sending code from 4 files (${kb} KB) to the Seance API (api.test); use --offline to keep it local`;
    expect(result.lines).toContain(notice);
    expect(result.lines).toContain("Questions by gemini (m)");
    // The consent question comes before the notice and before the first question.
    expect(result.asked.map((a) => a.id).slice(0, 2)).toEqual(["consent:send-code", `answer:${aiQuestions[0]?.id}`]);
    expect(net.calls.filter((call) => call.path === "/api/quiz")).toHaveLength(1);
    expect(net.calls.filter((call) => call.path === "/api/grade")).toHaveLength(1); // the explain question
    expect(net.calls[0]?.body.files.map((f: { path: string }) => f.path)).toEqual(Object.keys(fixtureSources()).sort());
    expect((await readState(dir)).cards).toBeTypeOf("object");
    expect(JSON.stringify(await readState(dir))).toContain('"source":"hosted"');
  });

  it("sends nothing and uses structural questions on No", async () => {
    const dir = await makeQuizProject();
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net, consent: "no" });
    expect(result.asked[0]?.id).toBe("consent:send-code");
    expect(net.calls).toHaveLength(0);
    expect(result.lines.some((line) => line.includes("sending"))).toBe(false);
    expect(result.asked).toHaveLength(6); // consent + 5 structural questions
    expect(JSON.stringify(await readState(dir))).toContain('"source":"structural"');
  });

  it("exits 130 and writes nothing when the consent question is cancelled", async () => {
    const dir = await makeQuizProject();
    const before = await readFile(join(dir, STATE), "utf8");
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net, consent: CANCEL });
    expect(result.code).toBe(130);
    expect(net.calls).toHaveLength(0);
    expect(await readFile(join(dir, STATE), "utf8")).toBe(before);
  });

  it("goes on with structural questions and says why when the API fails", async () => {
    const dir = await makeQuizProject();
    const net = fakeNet(() => new Response("<html>429</html>", { status: 429 }));
    const result = await runQuizWith(dir, { env: URL_ENV, net });
    expect(result.lines).toContain("seance quiz: Seance API unavailable (rate limited); questions from the code structure");
    expect(result.lines).toContain("Questions from the code structure (AI unavailable)");
    expect(result.asked.length).toBeGreaterThan(1);
  });

  it("does not ask or send when the user has their own keys", async () => {
    const dir = await makeQuizProject();
    const net = fakeNet();
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    const result = await runQuizWith(dir, { env: { ...URL_ENV, ...FAKE_KEY_ENV }, net, ai });
    expect(result.asked.some((a) => a.id.startsWith("consent:"))).toBe(false);
    expect(net.calls).toHaveLength(0);
    expect(result.lines.some((line) => line.startsWith("seance quiz: sending code from 4 files (") && line.includes("to your AI providers (gemini); use --offline to keep it local"))).toBe(true);
  });

  it("does not ask or send with --offline or with an unusable URL", async () => {
    for (const [options, env] of [[{ offline: true }, URL_ENV], [{}, { SEANCE_API_URL: "http://example.com" }], [{}, { SEANCE_API_URL: "" }], [{}, {}]] as const) {
      const dir = await makeQuizProject();
      const net = fakeNet();
      const result = await runQuizWith(dir, { options, env, net });
      expect(result.asked.some((a) => a.id.startsWith("consent:"))).toBe(false);
      expect(net.calls).toHaveLength(0);
    }
  });
});

describe("the default API URL (changed Dec 2, release)", () => {
  const LIVE = "https://seance-kiroween.netlify.app";
  it("offers the hosted API with no env and no own keys, and posts to the live origin after a Yes", async () => {
    const dir = await makeQuizProject();
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: {}, net, realDefault: true });
    expect(result.asked[0]).toMatchObject({
      kind: "select",
      id: "consent:send-code",
      message: `Send 4 files (${kb} KB) to the Seance API (seance-kiroween.netlify.app) for AI questions? It passes them to Gemini, NVIDIA or OpenRouter.`,
    });
    expect(net.calls.map((call) => call.origin)).toEqual([LIVE, LIVE]); // the quiz and the explain grade
  });
  it("sends nothing on No or Cancel", async () => {
    const noNet = fakeNet();
    const no = await runQuizWith(await makeQuizProject(), { env: {}, net: noNet, realDefault: true, consent: "no" });
    expect(no.asked[0]?.id).toBe("consent:send-code");
    expect(no.lines.some((line) => line.includes("sending"))).toBe(false);
    expect(noNet.calls).toHaveLength(0);
    const net = fakeNet();
    const dir = await makeQuizProject();
    const before = await readFile(join(dir, STATE), "utf8");
    const cancelled = await runQuizWith(dir, { env: {}, net, realDefault: true, consent: CANCEL });
    expect(cancelled.code).toBe(130);
    expect(net.calls).toHaveLength(0);
    expect(await readFile(join(dir, STATE), "utf8")).toBe(before);
  });
  it("asks nothing and sends nothing with --offline, with own keys, or with an empty SEANCE_API_URL", async () => {
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    for (const [options, env] of [[{ offline: true }, {}], [{}, { ...FAKE_KEY_ENV }], [{}, { SEANCE_API_URL: "" }]] as const) {
      const net = fakeNet();
      const result = await runQuizWith(await makeQuizProject(), { options, env, net, ai, realDefault: true });
      expect(result.asked.some((a) => a.id.startsWith("consent:"))).toBe(false);
      expect(net.calls).toHaveLength(0);
    }
  });
  it("lets SEANCE_API_URL win over the default", async () => {
    const net = fakeNet();
    await runQuizWith(await makeQuizProject(), { env: URL_ENV, net, realDefault: true });
    expect(net.calls.every((call) => call.origin === "https://api.test")).toBe(true);
  });
});
describe("files left out and files that do not fit (changed after review)", () => {
  // A last file that is almost 100 KB: all files are read (the content stays under the 100 KB read cap), but the JSON body
  // with the escapes and the paths is over 102 400 bytes, so fitQuizFiles drops this last file (files are sent in path order).
  const fixtureBytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0);
  const bigHead = Array.from({ length: 8 }, (_, i) => `export function bigFn${i}(a, b) { return a + b + ${i}; }`).join("\n") + "\n";
  const bigSource = `${bigHead}//${"x".repeat(102_400 - fixtureBytes - bigHead.length - 2 - 40)}\n`;
  const withBig = { ...fixtureSources(), "src/zbig.js": bigSource };
  const bigFiles = Object.entries(withBig).map(([path, content]) => ({ path, content }));
  const fittedKb = (fixtureBytes / 1024).toFixed(1);
  // What the user is asked: the id and the sorted choices of each of the 5 structural questions (the choices come from the map).
  const shown = (map: ReturnType<typeof buildStructureMap>) =>
    generateStructuralQuestions(map, { count: 5, seed: 0x2a, attempt: 0 }).map((q) => [`answer:${q.id}`, [...q.choices].sort()]);

  it("prints the left-out line after a Yes, before the notice, and sends only the fitting files", async () => {
    const dir = await makeQuizProject(withBig);
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net });
    const leftOut = "seance quiz: 1 file left out (the API takes 100 KB)";
    const notice = `seance quiz: sending code from 4 files (${fittedKb} KB) to the Seance API (api.test); use --offline to keep it local`;
    expect(result.asked[0]).toMatchObject({ id: "consent:send-code", message: expect.stringContaining(`Send 4 files (${fittedKb} KB) to the Seance API (api.test)`) });
    const at = (line: string) => result.lines.indexOf(line);
    expect(at("[consent asked]")).toBeGreaterThanOrEqual(0);
    expect(at(leftOut)).toBeGreaterThan(at("[consent asked]"));
    expect(at(notice)).toBeGreaterThan(at(leftOut));
    const posted = net.calls.filter((call) => call.path === "/api/quiz");
    expect(posted).toHaveLength(1);
    expect(posted[0]?.body.files.map((f: { path: string }) => f.path)).toEqual(Object.keys(fixtureSources()).sort());
  });

  it("on No prints no left-out line, sends nothing and quizzes on the full map", async () => {
    const dir = await makeQuizProject(withBig);
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net, consent: "no" });
    expect(net.calls).toHaveLength(0);
    expect(result.lines.some((line) => line.includes("left out") || line.includes("sending"))).toBe(false);
    const full = shown(buildStructureMap(bigFiles));
    // Precondition: the questions of the narrowed map differ, so this test can tell the two maps apart.
    expect(shown(buildStructureMap(files))).not.toEqual(full);
    expect(result.asked.slice(1).map((entry) => [entry.id, [...entry.choices].sort()])).toEqual(full);
  });

  it("asks nothing and sends nothing when no file fits the API limit", async () => {
    const oneFile = { "src/big.js": `${bigHead}//${"x".repeat(102_400 - bigHead.length - 2 - 1)}\n` };
    const dir = await makeQuizProject(oneFile);
    const net = fakeNet();
    const result = await runQuizWith(dir, { env: URL_ENV, net });
    expect(result.lines).toContain("seance quiz: no file fits the API's 100 KB limit; questions from the code structure");
    expect(result.asked.some((entry) => entry.id.startsWith("consent:"))).toBe(false);
    expect(net.calls).toHaveLength(0);
    expect(result.lines.some((line) => line.includes("sending") || line.includes("left out"))).toBe(false);
  });
});

describe("seance review with the hosted API", () => {
  const explain: QuizItem = {
    id: "e1",
    concept: "data-flow",
    kind: "explain",
    prompt: "Explain what loadUser does.",
    source: { path: "src/user-service.ts", line: 13 },
    origin: "ai",
    rubric: { keyPoints: ["creates a UserService", "passes the id to findUser", "returns the result of findUser"] },
  };
  const mcq: QuizItem = { id: "a", concept: "exports", kind: "mcq", prompt: "Which file exports A?", source: { path: "src/a.ts", line: 1 }, origin: "structural", choices: ["alpha", "beta"], answerIndex: 1 };
  const cardOf = (question: QuizItem) => ({ ease: 1.96, interval: 1, repetitions: 0, dueAt: "2026-11-29", concept: question.concept, question, addedAt: "2026-11-20", reviews: 0 });

  async function makeReviewProject(questions: QuizItem[]): Promise<string> {
    const dir = await makeTempDir("seance-review-hosted-");
    dirs.push(dir);
    const cards = Object.fromEntries(questions.map((q) => [cardKey(q), cardOf(q)]));
    await writeFiles(dir, { [STATE]: JSON.stringify({ schemaVersion: 1, cards }, null, 2) + "\n" });
    return dir;
  }

  async function runReviewWith(dir: string, net: FakeNet, consent: "yes" | "no", env: Record<string, string> = URL_ENV) {
    const { prompter, asked } = scriptedPrompter((entry) => (entry.id.startsWith("consent:") ? consent : entry.kind === "text" ? GOOD_ANSWER : "1"));
    const lines: string[] = [];
    const code = await runReview({ dir }, { cwd: process.cwd(), out: (line) => lines.push(line), prompter, isTTY: true, now: () => NOW, env, defaultApiUrl: null, fetch: net.fetch });
    return { code, lines, asked };
  }

  it("asks once and grades through the API on Yes", async () => {
    const dir = await makeReviewProject([explain, mcq]);
    const net = fakeNet();
    const result = await runReviewWith(dir, net, "yes");
    expect(result.asked.filter((a) => a.id.startsWith("consent:"))).toHaveLength(1);
    expect(result.asked[0]).toMatchObject({ id: "consent:send-answers", message: "Send your answers to the Seance API (api.test) for grading?", choices: ["Yes, send", "No, grade by keywords"] });
    expect(net.calls.map((call) => call.path)).toEqual(["/api/grade"]);
    expect(result.lines).toContain("seance review: sending your answers to the Seance API (api.test) for grading; use --offline to grade by keywords");
  });

  // Changed Dec 2 after manual test: a blank answer never reaches the API, and its notice is not printed.
  it("scores a blank explain answer 0 locally: no /api/grade call and no notice", async () => {
    const dir = await makeReviewProject([explain]);
    const net = fakeNet();
    const { prompter } = scriptedPrompter((entry) => (entry.id.startsWith("consent:") ? "yes" : entry.kind === "text" ? "   " : "1"));
    const lines: string[] = [];
    const code = await runReview({ dir }, { cwd: process.cwd(), out: (line) => lines.push(line), prompter, isTTY: true, now: () => NOW, env: URL_ENV, fetch: net.fetch });
    expect(code).toBe(0);
    expect(net.calls).toHaveLength(0);
    expect(lines).toContain("Explanation score: 0%");
    expect(lines).toContain("No answer was given.");
    expect(lines.some((line) => line.includes("sending your answers"))).toBe(false);
  });

  it("grades by keywords and sends nothing on No", async () => {
    const dir = await makeReviewProject([explain]);
    const net = fakeNet();
    const result = await runReviewWith(dir, net, "no");
    expect(net.calls).toHaveLength(0);
    expect(result.lines).toContain("Explanation score: 100% (rough keyword match)");
  });

  it("does not ask when no card needs grading, and does not ask without an API URL", async () => {
    const net = fakeNet();
    const onlyMcq = await runReviewWith(await makeReviewProject([mcq]), net, "yes");
    expect(onlyMcq.asked.some((a) => a.id.startsWith("consent:"))).toBe(false);
    const noUrl = await runReviewWith(await makeReviewProject([explain]), net, "yes", {});
    expect(noUrl.asked.some((a) => a.id.startsWith("consent:"))).toBe(false);
    expect(net.calls).toHaveLength(0);
  });
});
