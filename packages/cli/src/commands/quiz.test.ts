// Integration tests for `seance quiz` (Q1-Q10 of the design plus a few safety cases): temporary folders, a scripted Prompter,
// a fake AI provider and a fake git runner. No network, no terminal, no real git.
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildStructureMap, cardKey, generateStructuralQuestions } from "@seance/core";
import type { QuizItem } from "@seance/core";
import type { GitRunner } from "../git.js";
import { REAL_WRITE_OPS } from "../init-fs.js";
import { CANCEL, FAKE_KEY_ENV, fakeAi, fixtureSources, makeTempDir, scriptedPrompter, validAiQuestions, writeFiles, type Asked, type FakeAi } from "../test-support/quiz-fixtures.js";
import { runQuiz, type QuizOptions } from "./quiz.js";

const NOW = new Date(2026, 10, 30, 10, 0, 0); // local time: 2026-11-30 10:00
const PENDING_ID = "sync-0000002a";
const SEED = 0x2a;
const STATE = ".seance/state.json";
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const fixtureMap = buildStructureMap(Object.entries(fixtureSources()).map(([path, content]) => ({ path, content })));
/** The structural questions `seance quiz` makes for the fixture project with the pending id above (attempt 0). */
function structuralQuestions(attempt = 0): QuizItem[] {
  return generateStructuralQuestions(fixtureMap, { count: 5, seed: SEED, attempt }).map((q) => ({ ...q, origin: "structural" }) as QuizItem);
}

interface ProjectOptions {
  pending?: boolean;
  state?: Record<string, unknown>; // replaces the whole state object
  config?: { mode: string; passMark: number } | "invalid";
  files?: Record<string, string>;
}
async function makeProject(options: ProjectOptions = {}): Promise<string> {
  const dir = await makeTempDir();
  dirs.push(dir);
  await writeFiles(dir, options.files ?? fixtureSources());
  const pendingQuiz = { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: Object.keys(fixtureSources()).sort(), questions: structuralQuestions(), note: "keep" };
  const state = options.state ?? { schemaVersion: 1, lastSync: { at: "2026-11-29T08:00:00.000Z", commit: null, files: {} }, ...(options.pending === false ? {} : { pendingQuiz }), cards: {} };
  await writeFiles(dir, { [STATE]: JSON.stringify(state, null, 2) + "\n" });
  if (options.config !== undefined) {
    const gate = options.config === "invalid" ? { mode: "loud", passMark: 0.7 } : options.config;
    await writeFiles(dir, { ".seance/config.json": JSON.stringify({ schemaVersion: 1, answers: {}, targets: ["kiro"], gate, dependencyGuard: { allow: [] }, createdWith: "0.0.0" }) });
  }
  return dir;
}

interface RunOptions {
  options?: QuizOptions;
  env?: Record<string, string>;
  isTTY?: boolean;
  ai?: FakeAi;
  git?: GitRunner;
  fs?: Parameters<typeof runQuiz>[1]["fs"];
  decide?: (asked: Asked, index: number) => string | typeof CANCEL;
}
async function run(dir: string, opts: RunOptions = {}) {
  const events: string[] = [];
  const { prompter, asked } = scriptedPrompter((entry, index) => {
    events.push(`ask:${index}`);
    return (opts.decide ?? (() => "0"))(entry, index);
  });
  const lines: string[] = [];
  const code = await runQuiz(
    { dir, ...opts.options },
    {
      cwd: process.cwd(),
      out: (line) => {
        lines.push(line);
        events.push(`out:${line}`);
      },
      prompter,
      isTTY: opts.isTTY ?? true,
      now: () => NOW,
      env: opts.env ?? {},
      defaultApiUrl: null, // tests never use the real default URL
      ...(opts.ai === undefined ? {} : { clientFactory: opts.ai.factory }),
      ...(opts.git === undefined ? {} : { git: opts.git }),
      ...(opts.fs === undefined ? {} : { fs: opts.fs }),
    },
  );
  return { code, lines, events, asked };
}
const readText = (dir: string): Promise<string> => readFile(join(dir, STATE), "utf8");
async function readJson(dir: string): Promise<Record<string, any>> {
  return JSON.parse(await readText(dir)) as Record<string, any>;
}
/** Answers a structural quiz: the correct choice, except for the question numbers in `wrong`. */
function answerStructural(wrong: number[]): (asked: Asked, index: number) => string {
  const questions = structuralQuestions();
  return (asked, index) => {
    const question = questions[index];
    if (question === undefined || question.kind === "explain") return "0";
    return String(wrong.includes(index) ? (question.answerIndex + 1) % question.choices.length : question.answerIndex);
  };
}
const GOOD_ANSWER = "It creates a UserService, passes the id to findUser and returns the result of findUser";
/** Answers an AI quiz made from `validAiQuestions()`: finds the right choice by its text. */
function answerAi(wrongPrompts: string[] = []): (asked: Asked) => string {
  return (asked) => {
    if (asked.kind === "text") return GOOD_ANSWER;
    const known = validAiQuestions().find((q) => asked.message.includes(String(q["prompt"])));
    if (known === undefined || known["kind"] === "explain") return "0";
    const right = asked.choices.indexOf(String(known["answer"]));
    const pick = wrongPrompts.some((p) => asked.message.includes(p)) ? (right + 1) % asked.choices.length : right;
    return String(pick);
  };
}
/** A state whose pending quiz lists a file that is gone and stores one explain question (so no code is read or sent). */
function storedExplainState(): Record<string, unknown> {
  const explain = validAiQuestions().find((q) => q["kind"] === "explain");
  const question: Record<string, unknown> = { ...explain, id: "stored-explain-1", origin: "structural" };
  delete question["refs"];
  return { schemaVersion: 1, cards: {}, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["src/user-service.ts"], questions: [question] } };
}const GRADE_REPLY = '{"covered":[0,1,2],"feedback":"Good explanation."}';

describe("Q1: offline quiz on a pending quiz", () => {
  it("prints the map first, asks 5 structural questions, saves cards and exits 1 below a strict pass mark", async () => {
    expect(structuralQuestions()).toHaveLength(5);
    const dir = await makeProject({ config: { mode: "strict", passMark: 0.7 } });
    const before = await readJson(dir);
    const ai = fakeAi({});
    const result = await run(dir, { options: { offline: true }, env: { ...FAKE_KEY_ENV }, ai, decide: answerStructural([0, 1]) });
    expect(ai.clients).toBe(0);
    expect(result.asked).toHaveLength(5);
    expect(result.events.findIndex((e) => e.startsWith("out:Structure map:"))).toBeLessThan(result.events.indexOf("ask:0"));
    expect(result.lines).toContain("Questions from the code structure (offline)");
    expect(result.lines).toContain("Score: 60% (pass mark 70%).");
    expect(result.lines).toContain("Not passed. Run seance quiz again to retake it (choices reshuffled).");
    expect(result.code).toBe(1);
    const after = await readJson(dir);
    const missedKeys = new Set(structuralQuestions().slice(0, 2).map(cardKey));
    expect(Object.keys(after["cards"]).sort()).toEqual([...missedKeys].sort());
    for (const card of Object.values<any>(after["cards"])) expect(card).toMatchObject({ dueAt: "2026-12-01", addedAt: "2026-11-30", reviews: 0, interval: 1 });
    expect(after["pendingQuiz"]).toMatchObject({ attempts: 1, note: "keep", id: PENDING_ID, lastResult: { score: 0.6, understood: false, source: "offline" } });
    expect(JSON.stringify(after["lastSync"])).toBe(JSON.stringify(before["lastSync"]));
  });

  it("exits 0 and saves no card when everything is right", async () => {
    const dir = await makeProject({ config: { mode: "strict", passMark: 0.7 } });
    const result = await run(dir, { options: { offline: true }, decide: answerStructural([]) });
    expect(result.code).toBe(0);
    expect(result.lines).toContain("Passed.");
    expect((await readJson(dir))["cards"]).toEqual({});
  });
});

describe("Q2: quiz with a local AI provider", () => {
  it("prints the network notice before the first provider call and grades the explain question with the provider", async () => {
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: GRADE_REPLY });
    const dir = await makeProject();
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: answerAi(["Which file exports"]) });
    const noticeAt = result.lines.findIndex((line) => line.startsWith("seance quiz: sending code from 4 files ("));
    expect(noticeAt).toBeGreaterThanOrEqual(0);
    expect(result.lines[noticeAt]).toContain("to your AI providers (gemini); use --offline to keep it local");
    expect(result.lines).toContain("Questions by gemini (test-model-gemini)");
    expect(ai.calls.map((c) => c.kind)).toEqual(["quiz", "grade"]);
    expect(result.lines).toContain("Explanation score: 100%");
    expect(result.lines).toContain("Good explanation.");
    expect(result.lines).toContain("Score: 80% (pass mark 70%).");
    expect(result.code).toBe(0);
    const state = await readJson(dir);
    expect(Object.values<any>(state["cards"]).map((card) => card.concept)).toEqual(["exports"]);
    expect(state["pendingQuiz"].lastResult.source).toBe("local-ai");
  });

  it("prints the notice before the first call (order)", async () => {
    const order: string[] = [];
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: validAiQuestions() }), gradeReply: GRADE_REPLY }, (kind) => order.push(`call:${kind}`));
    const dir = await makeProject();
    const lines: string[] = [];
    const { prompter } = scriptedPrompter((asked) => answerAi()(asked));
    await runQuiz({ dir }, { cwd: process.cwd(), out: (l) => { lines.push(l); order.push(`out:${l.slice(0, 30)}`); }, prompter, isTTY: true, now: () => NOW, env: { ...FAKE_KEY_ENV }, clientFactory: ai.factory });
    expect(order.findIndex((e) => e.startsWith("out:seance quiz: sending code"))).toBeLessThan(order.indexOf("call:quiz"));
  });
});

describe("Q3: no provider keys", () => {
  it("makes structural questions, prints no notice and never builds a client", async () => {
    const ai = fakeAi({});
    const dir = await makeProject();
    const result = await run(dir, { env: {}, ai, decide: answerStructural([]) });
    expect(ai.clients).toBe(0);
    expect(result.lines.some((line) => line.includes("sending code"))).toBe(false);
    expect(result.lines).toContain("Questions from the code structure (AI unavailable)");
    expect(result.code).toBe(0);
  });
});

describe("Q4: Ctrl+C", () => {
  it("leaves the state file untouched and exits 130", async () => {
    const dir = await makeProject();
    const before = await readText(dir);
    const result = await run(dir, { options: { offline: true }, decide: (_asked, index) => (index === 2 ? CANCEL : "0") });
    expect(result.code).toBe(130);
    expect(result.lines.at(-1)).toBe("quiz cancelled, nothing saved");
    expect(await readText(dir)).toBe(before);
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
});

describe("Q5: no terminal or a bad state file", () => {
  it("exits 1 without asking or calling the provider when stdin is not a terminal", async () => {
    const ai = fakeAi({});
    const dir = await makeProject();
    const before = await readText(dir);
    const result = await run(dir, { isTTY: false, env: { ...FAKE_KEY_ENV }, ai });
    expect(result.code).toBe(1);
    expect(result.lines).toEqual(["seance quiz needs a terminal (it asks questions)"]);
    expect(result.asked).toEqual([]);
    expect(ai.clients).toBe(0);
    expect(await readText(dir)).toBe(before);
  });
  it("exits 1 before any prompt when the state file is invalid", async () => {
    const dir = await makeProject();
    await writeFile(join(dir, STATE), "{");
    const result = await run(dir);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual(["seance quiz: .seance/state.json is invalid; fix or delete it"]);
    expect(result.asked).toEqual([]);
  });
  it("exits 1 for a --dir that is not a folder", async () => {
    const dir = await makeProject();
    const result = await run(join(dir, "missing"));
    expect(result.code).toBe(1);
    expect(result.lines).toEqual(["seance quiz: --dir is not a folder"]);
  });
});

describe("Q6: hostile model text", () => {
  it("prints and prompts only plain text", async () => {
    const hostile = validAiQuestions();
    // Choices of a name question must be names of the map, so the hostile choices go on the what-if question (changed Dec 2 after manual test).
    hostile[0] = { ...hostile[0], prompt: "Which file exports `add`?\x1b[2J\u202e" };
    hostile[3] = { ...hostile[3], choices: ["The error reaches the caller of loadUser\u202e", "loadUser quietly returns null\x1b[2J"], answer: "The error reaches the caller of loadUser\u202e" };
    const ai = fakeAi({ quizReply: JSON.stringify({ questions: hostile }), gradeReply: JSON.stringify({ covered: [0, 1, 2], feedback: "Nice\x1b[2J\u202e work\x07" }) });
    const dir = await makeProject();
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: (asked) => (asked.kind === "text" ? GOOD_ANSWER : "0") });
    const first = result.asked[0];
    expect(first?.message).toContain("Which file exports");
    const everything = [...result.lines, ...result.asked.flatMap((a) => [a.message, ...a.choices])].join("\n");
    expect(everything).not.toContain("\x1b");
    expect(everything).not.toContain("\u202e");
    expect(everything).not.toContain("\x07");
    expect(result.lines).toContain("Nice work");
  });
});

describe("Q7: retake", () => {
  it("reshuffles the choices on the second run and counts two attempts", async () => {
    const dir = await makeProject();
    const first = await run(dir, { options: { offline: true } });
    const second = await run(dir, { options: { offline: true } });
    expect(first.asked).toHaveLength(5);
    expect(second.asked).toHaveLength(5);
    expect(second.asked.some((q, i) => q.choices.join("|") !== first.asked[i]?.choices.join("|"))).toBe(true);
    expect((await readJson(dir))["pendingQuiz"].attempts).toBe(2);
  });
});

describe("Q8: the state file changes during the quiz", () => {
  /** A writeFile that edits the state file (adds `edited`) before the temp file is written, for the first `times` calls. */
  function editing(dir: string, times: number): { writeFile: (path: string, content: string) => Promise<void>; edits: () => number } {
    let edits = 0;
    return {
      edits: () => edits,
      writeFile: async (path, content) => {
        if (edits < times) {
          edits += 1;
          const current = JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, unknown>;
          await writeFile(join(dir, STATE), JSON.stringify({ ...current, edited: edits }, null, 2) + "\n");
        }
        await REAL_WRITE_OPS.writeFile(path, content);
      },
    };
  }
  it("merges once: the cards are saved and the edit is kept", async () => {
    const dir = await makeProject();
    const hook = editing(dir, 1);
    const result = await run(dir, { options: { offline: true }, fs: { writeFile: hook.writeFile }, decide: answerStructural([0]) });
    expect(result.code).toBe(0);
    const state = await readJson(dir);
    expect(state["edited"]).toBe(1);
    expect(Object.keys(state["cards"])).toEqual([cardKey(structuralQuestions()[0] as QuizItem)]);
  });
  it("gives up when it changes twice", async () => {
    const dir = await makeProject();
    const hook = editing(dir, 2);
    const result = await run(dir, { options: { offline: true }, fs: { writeFile: hook.writeFile } });
    expect(result.code).toBe(1);
    expect(result.lines.at(-1)).toBe("seance quiz: .seance/state.json changed during the quiz; results not saved");
  });
  it("reports a failed rename with its code", async () => {
    const dir = await makeProject();
    const result = await run(dir, { options: { offline: true }, fs: { rename: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } } });
    expect(result.code).toBe(1);
    expect(result.lines.at(-1)).toBe("seance quiz: could not write .seance/state.json: EACCES");
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
});

describe("Q9: no pending quiz", () => {
  it("quizzes on the JS/TS files git lists", async () => {
    const dir = await makeProject({ pending: false });
    const git: GitRunner = async () => ({ ok: true, stdout: "src/math.ts\0README.md\0src/user-service.ts\0" });
    const result = await run(dir, { options: { offline: true }, git });
    expect(result.lines.find((line) => line.startsWith("Structure map:"))).toContain("2 files (2 parsed)");
    expect(result.asked.length).toBeGreaterThan(0);
    expect((await readJson(dir))["pendingQuiz"]).toBeUndefined();
  });
  it("says so and exits 0 when git cannot answer", async () => {
    const dir = await makeProject({ pending: false });
    const result = await run(dir, { git: async () => ({ ok: false, reason: "not-found" }) });
    expect(result.code).toBe(0);
    expect(result.lines).toEqual(["seance quiz: no pending quiz; run seance sync after a change"]);
    expect(result.asked).toEqual([]);
  });
});

describe("Q10: the gate comes from the config", () => {
  it("is soft without a config, so a low score exits 0", async () => {
    const dir = await makeProject();
    const result = await run(dir, { options: { offline: true }, decide: answerStructural([0, 1, 2]) });
    expect(result.code).toBe(0);
    expect(result.lines).toContain("Allowed, but not understood yet. Run seance review when cards are due.");
  });
  it("warns about an invalid config and uses soft", async () => {
    const dir = await makeProject({ config: "invalid" });
    const result = await run(dir, { options: { offline: true }, decide: answerStructural([0, 1, 2]) });
    expect(result.code).toBe(0);
    expect(result.lines).toContain("seance quiz: .seance/config.json is invalid (gate.mode); using gate soft");
  });
});

describe("other cases", () => {
  it("does not read paths that leave the project (Q12)", async () => {
    // The project is a sub-folder; a valid secret.ts sits in the parent. If the path filter is missing, the file is read,
    // a map is built and (with keys) a provider client is created, so this test fails.
    const parent = await makeTempDir();
    dirs.push(parent);
    const project = join(parent, "project");
    await writeFiles(parent, { "secret.ts": "export const secret = 1;\nexport function leak(): number {\n  return secret;\n}\n" });
    const state = { schemaVersion: 1, cards: {}, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["../secret.ts"], questions: [] } };
    await writeFiles(project, { [STATE]: JSON.stringify(state) });
    const ai = fakeAi({});
    const result = await run(project, { env: { ...FAKE_KEY_ENV }, ai });
    expect(result.lines).toEqual(["seance quiz: nothing to quiz on (no readable JS or TS files)"]);
    expect(ai.clients).toBe(0);
    expect(ai.calls).toEqual([]);
    expect(result.asked).toEqual([]);
    expect(result.code).toBe(0);
  });
  it("does not follow absolute or backslash paths either", async () => {
    const dir = await makeProject({ pending: false });
    const state = { schemaVersion: 1, cards: {}, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["/etc/x.ts", "src\\..\\x.ts"], questions: [] } };
    await writeFile(join(dir, STATE), JSON.stringify(state));
    const ai = fakeAi({});
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai });
    expect(result.lines).toEqual(["seance quiz: nothing to quiz on (no readable JS or TS files)"]);
    expect(ai.clients).toBe(0);
  });
  it("prints the grading notice once before the first grade call when only stored questions exist (Q11)", async () => {
    const order: string[] = [];
    const ai = fakeAi({ gradeReply: GRADE_REPLY }, (kind) => order.push(`call:${kind}`));
    const dir = await makeProject({ files: { "README.md": "# hi\n" }, state: storedExplainState() });
    const notice = "seance quiz: sending your answers to your AI providers (gemini) for grading; use --offline to grade by keywords";
    const lines: string[] = [];
    const { prompter } = scriptedPrompter((asked) => (asked.kind === "text" ? GOOD_ANSWER : "0"));
    const code = await runQuiz({ dir }, { cwd: process.cwd(), out: (l) => { lines.push(l); order.push(l === notice ? "notice" : "out"); }, prompter, isTTY: true, now: () => NOW, env: { ...FAKE_KEY_ENV }, clientFactory: ai.factory });
    expect(code).toBe(0);
    expect(lines.filter((line) => line === notice)).toHaveLength(1);
    expect(lines.some((line) => line.includes("sending code"))).toBe(false);
    expect(ai.calls.map((c) => c.kind)).toEqual(["grade"]);
    expect(order.filter((entry) => entry !== "out")).toEqual(["notice", "call:grade"]);
  });
  // Changed Dec 2 after manual test: a blank answer is scored 0 here, so no notice is printed and no provider is called.
  it("scores a blank explain answer 0 without the grading notice or a provider call", async () => {
    const ai = fakeAi({ gradeReply: GRADE_REPLY });
    const dir = await makeProject({ files: { "README.md": "# hi\n" }, state: storedExplainState() });
    const result = await run(dir, { env: { ...FAKE_KEY_ENV }, ai, decide: (asked) => (asked.kind === "text" ? "  \n " : "0") });
    expect(result.code).toBe(0);
    expect(ai.calls).toEqual([]);
    expect(ai.clients).toBe(0);
    expect(result.lines).toContain("Explanation score: 0%");
    expect(result.lines).toContain("No answer was given.");
    expect(result.lines.some((line) => line.includes("sending"))).toBe(false);
  });
  it("prints no grading notice with --offline or without keys when only stored questions exist", async () => {
    const dir = await makeProject({ files: { "README.md": "# hi\n" }, state: storedExplainState() });
    const ai = fakeAi({ gradeReply: GRADE_REPLY });
    const offline = await run(dir, { options: { offline: true }, env: { ...FAKE_KEY_ENV }, ai, decide: (asked) => (asked.kind === "text" ? GOOD_ANSWER : "0") });
    expect(offline.lines.some((line) => line.includes("sending"))).toBe(false);
    const noKeys = await run(dir, { env: {}, ai, decide: (asked) => (asked.kind === "text" ? GOOD_ANSWER : "0") });
    expect(noKeys.lines.some((line) => line.includes("sending"))).toBe(false);
    expect(ai.clients).toBe(0);
  });  it("uses the stored questions when the files give none, with reshuffled choices", async () => {
    const dir = await makeProject({ files: { "README.md": "# hi\n" } });
    const result = await run(dir, { options: { offline: true } });
    expect(result.asked).toHaveLength(5);
    expect(result.lines.some((line) => line.startsWith("Structure map:"))).toBe(true);
    expect(result.code).toBe(0);
  });
  it("says there is nothing to quiz on when there are no files and no stored questions", async () => {
    const dir = await makeProject({ files: { "README.md": "# hi\n" }, state: { schemaVersion: 1, cards: {} }, pending: false });
    const result = await run(dir, { git: async () => ({ ok: true, stdout: "README.md\0" }) });
    expect(result.lines).toEqual(["seance quiz: nothing to quiz on (no readable JS or TS files)"]);
    expect(result.code).toBe(0);
  });
});
