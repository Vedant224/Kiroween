// Tests for the quiz backends: offline and structural make no network call; local-ai uses the fake provider and falls back.
import { readChainConfig } from "@seance/ai";
import { buildStructureMap, checkAiQuiz, decisionPromptText, type DecisionEntry, type QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
import { createHostedApi } from "./hosted-api.js";
import { createBackend } from "./quiz-backend.js";
import { FAKE_KEY_ENV, fakeAi, fixtureSources, validAiQuestions } from "./test-support/quiz-fixtures.js";

const files = Object.entries(fixtureSources()).map(([path, content]) => ({ path, content }));
const map = buildStructureMap(files);
const config = readChainConfig(FAKE_KEY_ENV);
const rubric = { keyPoints: ["creates a UserService", "passes the id to findUser", "returns the result of findUser"] };
const explain: QuizItem = { id: "e1", concept: "data-flow", kind: "explain", prompt: "Explain loadUser.", source: { path: "src/user-service.ts" }, origin: "ai", rubric };

describe("offline and structural backends", () => {
  for (const source of ["offline", "structural"] as const) {
    it(`${source}: makes structural questions and never calls a provider`, async () => {
      const ai = fakeAi({});
      const backend = createBackend(source, { config, clientFactory: ai.factory });
      expect(backend.sendsCode).toBe(false);
      expect(backend.label).toBe("none");
      const quiz = await backend.makeQuiz({ map, files, seed: 1, attempt: 0 });
      expect(quiz.servedBy).toBe("structural");
      expect(quiz.questions.length).toBeGreaterThan(0);
      expect(quiz.questions.every((q) => q.origin === "structural")).toBe(true);
      const grade = await backend.grade(explain, "It creates a UserService and passes the id to findUser, then returns the result of findUser");
      expect(grade).toMatchObject({ rough: true });
      expect(grade.score).toBeGreaterThan(0.5);
      expect(ai.clients).toBe(0);
      expect(ai.calls).toEqual([]);
    });
  }

  it("grades a blank answer 0 and refuses a question without a rubric", async () => {
    const backend = createBackend("offline", { config });
    expect(await backend.grade(explain, "   ")).toEqual({ score: 0, feedback: "No answer was given.", rough: false });
    await expect(backend.grade({ ...explain, kind: "mcq" } as unknown as QuizItem, "x")).rejects.toThrow(RangeError);
  });
});

describe("local-ai backend", () => {
  it("returns the fake provider's questions and who served them", async () => {
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }) });
    const backend = createBackend("local-ai", { config, clientFactory: ai.factory });
    expect(backend.sendsCode).toBe(true);
    expect(backend.label).toBe("gemini");
    const quiz = await backend.makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.model).toBe("test-model-gemini");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.filter((q) => q.origin === "ai")).toHaveLength(5);
    expect(ai.calls.map((c) => c.kind)).toEqual(["quiz"]);
  });

  it("falls back to structural questions when the provider's reply is bad", async () => {
    const ai = fakeAi({ quizReply: "not json" });
    const quiz = await createBackend("local-ai", { config, clientFactory: ai.factory }).makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(quiz.servedBy).toBe("structural");
    expect(quiz.model).toBeUndefined();
    expect(quiz.questions.length).toBeGreaterThan(0);
  });

  it("grades with the provider and falls back to keywords when it fails", async () => {
    const answer = "It creates a UserService, passes the id to findUser and returns the result of findUser";
    const good = fakeAi({ gradeReply: '{"covered":[0,1,2],"feedback":"Good."}' });
    expect(await createBackend("local-ai", { config, clientFactory: good.factory }).grade(explain, answer)).toEqual({ score: 1, feedback: "Good.", rough: false });
    const bad = fakeAi({ gradeReply: "oops" });
    const grade = await createBackend("local-ai", { config, clientFactory: bad.factory }).grade(explain, answer);
    expect(grade.rough).toBe(true);
    expect(grade.score).toBeGreaterThan(0);
  });

  it("lists each provider once and never a key", () => {
    const many = readChainConfig({ GEMINI_API_KEY: "k1", GEMINI_MODEL: "a,b", NVIDIA_API_KEY: "k2", NVIDIA_MODEL: "c" });
    const label = createBackend("local-ai", { config: many }).label;
    expect(label).toBe("gemini, nvidia");
    expect(label).not.toContain("k1");
  });
});
describe("destination (C4)", () => {
  it("names where code goes; local-ai reads like the Task 7 notice", () => {
    expect(createBackend("offline", { config }).destination).toBe("this computer");
    expect(createBackend("structural", { config }).destination).toBe("this computer");
    expect(createBackend("local-ai", { config }).destination).toBe("your AI providers (gemini)");
  });
});

describe("hosted backend (C2)", () => {
  const aiChecked = checkAiQuiz({ questions: validAiQuestions() }, map, { seed: 0, attempt: 0 });
  const aiQuestions = aiChecked.ok ? aiChecked.value : [];
  const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
  const answer = "It creates a UserService, passes the id to findUser and returns the result of findUser";

  /** A backend whose fake fetch answers with `respond`; `posts` records the paths and bodies. */
  function setup(respond: (path: string, body: any) => Response | Promise<Response>) {
    const posts: { path: string; body: any }[] = [];
    const warnings: string[] = [];
    const hosted = createHostedApi(new URL("https://api.test"), {
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        const body = JSON.parse(String(init?.body));
        posts.push({ path, body });
        return respond(path, body);
      },
    });
    const backend = createBackend("hosted", { config: readChainConfig({}), hosted, warn: (line) => warnings.push(line) });
    return { backend, posts, warnings };
  }

  it("needs a HostedApi", () => {
    expect(() => createBackend("hosted", { config })).toThrow(RangeError);
  });

  it("identifies itself by host", () => {
    const { backend } = setup(() => reply({}));
    expect(backend).toMatchObject({ source: "hosted", sendsCode: true, label: "api.test", destination: "the Seance API (api.test)" });
  });

  it("posts the files with seed and attempt and returns the reply's questions", async () => {
    expect(aiQuestions).toHaveLength(5);
    const { backend, posts, warnings } = setup(() => reply({ questions: aiQuestions, servedBy: "gemini", model: "m" }));
    const quiz = await backend.makeQuiz({ map, files, seed: 7, attempt: 2 });
    expect(quiz).toEqual({ questions: aiQuestions, servedBy: "gemini", model: "m" });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.path).toBe("/api/quiz");
    expect(posts[0]?.body).toEqual({ files, seed: 7, attempt: 2 });
    expect(warnings).toEqual([]);
  });

  it("cuts a reply of 8 valid questions to the first 5 (changed after review)", async () => {
    const eight = [...aiQuestions, ...aiQuestions.slice(0, 3).map((q) => ({ ...q, id: `${q.id}-extra` }))];
    expect(eight).toHaveLength(8);
    const { backend } = setup(() => reply({ questions: eight, servedBy: "gemini", model: "m" }));
    const quiz = await backend.makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(quiz.questions).toEqual(aiQuestions);
    expect(quiz.servedBy).toBe("gemini");
  });

  it("tops a reply of 3 questions up to 5 with local structural questions", async () => {
    const { backend } = setup(() => reply({ questions: aiQuestions.slice(0, 3), servedBy: "nvidia" }));
    const quiz = await backend.makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(quiz.servedBy).toBe("nvidia");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.filter((q) => q.origin === "ai")).toHaveLength(3);
    expect(quiz.questions.filter((q) => q.origin === "structural")).toHaveLength(2);
  });

  it("drops questions about a file that was not sent", async () => {
    const stray = { ...aiQuestions[0], source: { path: "src/other.ts" } };
    const { backend } = setup(() => reply({ questions: [...aiQuestions.slice(0, 3), stray], servedBy: "gemini" }));
    const quiz = await backend.makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(quiz.questions.some((q) => q.source?.path === "src/other.ts")).toBe(false);
  });

  it("falls back to structural questions and says why, for each failure", async () => {
    const cases: [string, () => Response | Promise<Response>][] = [
      ["rate limited", () => new Response("<html>429</html>", { status: 429 })],
      ["HTTP 500", () => reply({ error: "x" }, 500)],
      ["invalid reply", () => reply({ questions: [], servedBy: "evil" })],
      ["invalid reply", () => new Response("a".repeat(262_145))],
      ["network", () => Promise.reject(new TypeError("redirect"))],
      ["timeout", () => Promise.reject(new DOMException("stop", "AbortError"))],
    ];
    for (const [reason, respond] of cases) {
      const { backend, warnings } = setup(respond);
      const quiz = await backend.makeQuiz({ map, files, seed: 1, attempt: 0 });
      expect(quiz.servedBy).toBe("structural");
      expect(quiz.questions.length).toBeGreaterThan(0);
      expect(quiz.questions.every((q) => q.origin === "structural")).toBe(true);
      expect(warnings).toEqual([`Seance API unavailable (${reason}); questions from the code structure`]);
    }
  });

  it("sends only the files that fit and makes no call when none fits", async () => {
    const big = [{ path: "src/big.ts", content: "a".repeat(102_400) }];
    const { backend, posts } = setup(() => reply({}));
    const quiz = await backend.makeQuiz({ map: buildStructureMap(big), files: big, seed: 0, attempt: 0 });
    expect(posts).toHaveLength(0);
    expect(quiz.servedBy).toBe("structural");
  });

  it("grades through the API and falls back to keywords with a line", async () => {
    const good = setup(() => reply({ score: 0.8, feedback: "Good.", rough: false, servedBy: "gemini" }));
    expect(await good.backend.grade(explain, answer)).toEqual({ score: 0.8, feedback: "Good.", rough: false });
    expect(good.posts[0]).toEqual({ path: "/api/grade", body: { item: explain, answer } });
    const bad = setup(() => reply({}, 503));
    const grade = await bad.backend.grade(explain, answer);
    expect(grade.rough).toBe(true);
    expect(grade.score).toBeGreaterThan(0.5);
    expect(bad.warnings).toEqual(["Seance API unavailable (HTTP 503); graded by keywords"]);
    const odd = setup(() => reply({ score: 7 }));
    await odd.backend.grade(explain, answer);
    expect(odd.warnings).toEqual(["Seance API unavailable (invalid reply); graded by keywords"]);
  });

  it("sends nothing for a blank answer and cuts a long answer to 2 000 characters", async () => {
    const blank = setup(() => reply({}));
    expect(await blank.backend.grade(explain, "   ")).toEqual({ score: 0, feedback: "No answer was given.", rough: false });
    expect(blank.posts).toHaveLength(0);
    const long = setup(() => reply({ score: 0.5, feedback: "ok", rough: false, servedBy: "gemini" }));
    await long.backend.grade(explain, "x".repeat(3_000));
    expect(long.posts[0]?.body.answer).toHaveLength(2_000);
  });
});

// Task 13: the decision in the backends (seance-quiz 11.3, 11.4; hosted-api 9.10).
describe("decision in the backends", () => {
  const decision: DecisionEntry = {
    date: "2026-11-30",
    task: "5",
    title: "Manifest",
    line: 9,
    fields: { built: "a manifest", chose: "hash manifest", why: "edited files must never be overwritten" },
  };
  const decisionItem: QuizItem = {
    id: "ai:mcq:0",
    kind: "mcq",
    concept: "decision",
    prompt: "Why was the hash manifest chosen?",
    source: { path: "DECISIONS.md", line: 9 },
    origin: "ai",
    choices: ["Edited files are never overwritten", "It is faster"],
    answerIndex: 0,
  };
  function hostedSetup(questions: unknown[]) {
    const posts: { path: string; body: any }[] = [];
    const hosted = createHostedApi(new URL("https://api.test"), {
      fetch: async (url, init) => {
        posts.push({ path: new URL(String(url)).pathname, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ questions, servedBy: "gemini", model: "m" }));
      },
    });
    return { backend: createBackend("hosted", { config: readChainConfig({}), hosted }), posts };
  }
  it("the structural backends ignore the decision", async () => {
    for (const source of ["offline", "structural"] as const) {
      const backend = createBackend(source, { config });
      const without = await backend.makeQuiz({ map, files, seed: 1, attempt: 0 });
      expect(await backend.makeQuiz({ map, files, seed: 1, attempt: 0, decision })).toEqual(without);
    }
  });
  it("local-ai passes the decision to the provider prompt", async () => {
    const ai = fakeAi({ quizReply: "not json" });
    await createBackend("local-ai", { config, clientFactory: ai.factory }).makeQuiz({ map, files, seed: 0, attempt: 0, decision });
    expect(ai.calls[0]?.text).toContain("## Latest decision (DECISIONS.md)");
    const plain = fakeAi({ quizReply: "not json" });
    await createBackend("local-ai", { config, clientFactory: plain.factory }).makeQuiz({ map, files, seed: 0, attempt: 0 });
    expect(plain.calls[0]?.text).not.toContain("Latest decision");
  });
  it("hosted sends decisionPromptText with the files and keeps a DECISIONS.md question", async () => {
    const { backend, posts } = hostedSetup([decisionItem, ...aiQuestionsOf(4)]);
    const quiz = await backend.makeQuiz({ map, files, seed: 1, attempt: 0, decision });
    expect(posts[0]?.body).toEqual({ files, seed: 1, attempt: 0, decision: decisionPromptText(decision) });
    expect(quiz.questions.map((q) => q.concept)).toContain("decision");
  });
  it("hosted without a decision sends no decision key and drops a DECISIONS.md question", async () => {
    const { backend, posts } = hostedSetup([decisionItem, ...aiQuestionsOf(4)]);
    const quiz = await backend.makeQuiz({ map, files, seed: 1, attempt: 0 });
    expect(Object.keys(posts[0]?.body ?? {})).toEqual(["files", "seed", "attempt"]);
    expect(quiz.questions.map((q) => q.concept)).not.toContain("decision");
  });
  it("hosted counts the decision in the body size: fewer files fit", async () => {
    const big = [0, 1, 2].map((i) => ({ path: `src/big${i}.ts`, content: `export const A${i} = "${"a".repeat(33_000)}";\n` }));
    const bigMap = buildStructureMap(big);
    const without = hostedSetup([decisionItem]);
    await without.backend.makeQuiz({ map: bigMap, files: big, seed: 0, attempt: 0 });
    const long: DecisionEntry = { ...decision, fields: { ...decision.fields, built: "b".repeat(1_000), stuck: "s".repeat(1_000), options: "o".repeat(1_000), openQuestions: "q".repeat(1_000) } };
    const withDecision = hostedSetup([decisionItem]);
    await withDecision.backend.makeQuiz({ map: bigMap, files: big, seed: 0, attempt: 0, decision: long });
    expect(without.posts[0]?.body.files).toHaveLength(3);
    expect(withDecision.posts[0]?.body.files.length).toBeLessThan(3);
  });
});
function aiQuestionsOf(count: number): QuizItem[] {
  const checked = checkAiQuiz({ questions: validAiQuestions() }, map, { seed: 0, attempt: 0 });
  return (checked.ok ? checked.value : []).slice(0, count);
}
