// Tests for the quiz backends: offline and structural make no network call; local-ai uses the fake provider and falls back.
import { readChainConfig } from "@seance/ai";
import { buildStructureMap, type QuizItem } from "@seance/core";
import { describe, expect, it } from "vitest";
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
