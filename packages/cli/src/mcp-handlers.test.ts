// Tests for the MCP handlers: temporary folders, an injected clock, random id and git runner. They check that the handlers never use
// the network or stdout, write once per finished quiz, merge once on a changed state and keep answers back until accepted.
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStructureMap, cardKey, generateStructuralQuestions, SeanceStateSchema } from "@seance/core";
import type { QuizItem } from "@seance/core";
import type { GitRunner } from "./git.js";
import { REAL_WRITE_OPS, type WriteOps } from "./init-fs.js";
import { createMcpHandlers, type McpDeps } from "./mcp-handlers.js";
import { fixtureSources, makeTempDir, writeFiles } from "./test-support/quiz-fixtures.js";

const NOW = new Date(2026, 10, 30, 10, 0, 0); // local time: 2026-11-30 10:00
const PENDING_ID = "sync-0000002a";
const SEED = 0x2a;
const STATE = ".seance/state.json";
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const fixtureMap = buildStructureMap(Object.entries(fixtureSources()).map(([path, content]) => ({ path, content })));
function structuralQuestions(attempt = 0): QuizItem[] {
  return generateStructuralQuestions(fixtureMap, { count: 5, seed: SEED, attempt }).map((q) => ({ ...q, origin: "structural" }) as QuizItem);
}

async function makeProject(options: { pending?: boolean; state?: unknown; files?: Record<string, string>; extra?: Record<string, string> } = {}): Promise<string> {
  const dir = await makeTempDir("seance-mcp-test-");
  dirs.push(dir);
  await writeFiles(dir, options.files ?? fixtureSources());
  const pendingQuiz = { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: Object.keys(fixtureSources()).sort(), questions: structuralQuestions() };
  const state = options.state ?? { schemaVersion: 1, lastSync: { at: "2026-11-29T08:00:00.000Z", commit: null, files: {} }, ...(options.pending === false ? {} : { pendingQuiz }), cards: {} };
  await writeFiles(dir, { [STATE]: typeof state === "string" ? state : JSON.stringify(state, null, 2) + "\n", ...(options.extra ?? {}) });
  return dir;
}

interface Harness {
  handlers: ReturnType<typeof createMcpHandlers>;
  errLines: string[];
  ids: string[];
}
function harness(dir: string, extra: Partial<McpDeps> = {}): Harness {
  const errLines: string[] = [];
  const ids: string[] = [];
  let counter = 0;
  const deps: McpDeps = {
    cwd: dir,
    err: (line) => errLines.push(line),
    now: () => NOW,
    randomId: () => {
      counter += 1;
      const id = `mq_${counter.toString(16).padStart(16, "0")}`;
      ids.push(id);
      return id;
    },
    ...extra,
  };
  return { handlers: createMcpHandlers(dir, deps), errLines, ids };
}

type Reply = { ok: boolean; code?: string; text: string };
function json(reply: Reply): Record<string, any> {
  expect(reply.ok).toBe(true);
  return JSON.parse(reply.text) as Record<string, any>;
}
async function readJson(dir: string): Promise<Record<string, any>> {
  return JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, any>;
}

/** Plays the whole quiz: `wrong` is the set of question numbers (1-based) answered wrongly; the others are right. */
async function playQuiz(h: Harness, wrong: readonly number[]): Promise<Record<string, any>> {
  const started = json(await h.handlers.startQuiz());
  const expected = structuralQuestions();
  let question = started.question as { id: string; number: number; choices: { number: number; text: string }[] };
  let last: Record<string, any> = {};
  for (let number = 1; number <= expected.length; number += 1) {
    const item = expected[number - 1] as QuizItem;
    expect(question.id).toBe(`q${number}`); // opaque: by position, never the internal id (changed after review)
    if (item.kind === "explain") throw new Error("structural quizzes have no explain question");
    // The tool shows the choices numbered from 1; the answer is sent as the number the user sees (changed Dec 2 after manual test).
    expect(question.choices.map((choice) => choice.number)).toEqual(item.choices.map((_text, index) => index + 1));
    expect(question.choices.map((choice) => choice.text)).toEqual(item.choices);
    const pick = wrong.includes(number) ? (item.answerIndex + 1) % item.choices.length : item.answerIndex;
    last = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: question.id, choiceNumber: pick + 1 }));
    expect(last.result).toEqual({ kind: "choice", correct: !wrong.includes(number), answer: item.choices[item.answerIndex] });
    if (last.next !== null) question = last.next;
  }
  return last;
}

describe("get_project_context", () => {
  it("returns project: null without PROJECT.md", async () => {
    const h = harness(await makeProject());
    const out = json(await h.handlers.getProjectContext());
    expect(out.project).toBeNull();
    expect(out.state).toBe("ok");
    expect(out.pendingQuiz.files).toEqual(Object.keys(fixtureSources()).sort());
    expect(out.summary[0]).toContain("Structure map: 4 files");
    expect(out.cards).toEqual({ total: 0, due: 0, nextReview: null });
    expect(out.lastSync).toBe("2026-11-29T08:00:00.000Z");
  });
  it("cuts a 100 KB PROJECT.md", async () => {
    const h = harness(await makeProject({ extra: { "PROJECT.md": "# P\n" + "line of text\n".repeat(8_000) } }));
    const out = json(await h.handlers.getProjectContext());
    expect(out.project.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(out.project.text))).toBeLessThanOrEqual(32_768);
  });
  it("still returns PROJECT.md when the state is invalid", async () => {
    const h = harness(await makeProject({ state: "{ not json", extra: { "PROJECT.md": "# P\n" } }));
    expect(json(await h.handlers.getProjectContext())).toEqual({ project: { text: "# P\n", truncated: false }, state: "invalid" });
  });
  it("runs no git command", async () => {
    const git = vi.fn<GitRunner>(async () => ({ ok: false, reason: "failed" }));
    const h = harness(await makeProject(), { git });
    await h.handlers.getProjectContext();
    expect(git).not.toHaveBeenCalled();
  });
});

describe("get_due_reviews", () => {
  it("returns state-invalid for an invalid state", async () => {
    const h = harness(await makeProject({ state: "[]" }));
    expect(await h.handlers.getDueReviews()).toEqual({ ok: false, code: "state-invalid", text: "seance: .seance/state.json is invalid; fix or delete it" });
  });
  it("lists a due card without its answer, and never writes the state", async () => {
    const question = structuralQuestions().find((item) => item.kind === "mcq") as QuizItem;
    const card = { ease: 2.5, interval: 1, repetitions: 0, dueAt: "2026-11-01", concept: question.concept, question, addedAt: "2026-10-01", reviews: 0 };
    const dir = await makeProject({ state: { schemaVersion: 1, cards: { [cardKey(question)]: card } } });
    const before = await readFile(join(dir, STATE), "utf8");
    const out = json(await harness(dir).handlers.getDueReviews());
    expect(out.due).toHaveLength(1);
    expect(JSON.stringify(out)).not.toMatch(/answerIndex|rubric|modelAnswer/);
    expect(await readFile(join(dir, STATE), "utf8")).toBe(before);
  });
});

describe("get_decisions", () => {
  const entries = [1, 2, 3, 4, 5].map((n) => `## 2026-12-0${n} Task ${n}: Title ${n}\n- Built: b${n}\n- Chose: c${n}\n- Why: w${n}\n`).join("\n");
  it("gives the last two entries, newest first", async () => {
    const h = harness(await makeProject({ extra: { "DECISIONS.md": `# Decisions\n\n${entries}` } }));
    const out = json(await h.handlers.getDecisions({ count: 2 }));
    expect(out.entries.map((entry: { task: string }) => entry.task)).toEqual(["5", "4"]);
    expect(out.total).toBe(5);
    expect(out.entries[0].stuck).toBeNull();
  });
  it("returns no entries and a note without the file", async () => {
    const out = json(await harness(await makeProject()).handlers.getDecisions({}));
    expect(out).toMatchObject({ entries: [], total: 0 });
    expect(out.note).toEqual(expect.any(String));
  });
});

describe("start_quiz", () => {
  it("uses the pending quiz's files and opens a quiz", async () => {
    const h = harness(await makeProject());
    const out = json(await h.handlers.startQuiz());
    expect(out.quizId).toBe("mq_0000000000000001");
    expect(out.questionCount).toBe(5);
    expect(out.summary[0]).toContain("4 files");
    expect(out.question).toMatchObject({ id: "q1", number: 1, total: 5 });
    expect(JSON.stringify(out)).not.toMatch(/answerIndex|rubric/);
  });
  it("uses git's JS/TS files when there is no pending quiz", async () => {
    const dir = await makeProject({ pending: false });
    const git: GitRunner = async () => ({ ok: true, stdout: "src/math.ts\0README.md\0src/user-service.ts\0" });
    const out = json(await harness(dir, { git }).handlers.startQuiz());
    expect(out.summary[0]).toContain("2 files (2 parsed)");
    expect(out.quizId).toMatch(/^mq_[0-9a-f]{16}$/);
  });
  it("says there is nothing to quiz on when git fails", async () => {
    const dir = await makeProject({ pending: false });
    const out = json(await harness(dir, { git: async () => ({ ok: false, reason: "not-found" }) }).handlers.startQuiz());
    expect(out).toEqual({ quizId: null, note: "no pending quiz; run seance sync after a change" });
  });
  it("says there is nothing to quiz on when no file is readable", async () => {
    const dir = await makeProject({ pending: false, files: { "README.md": "# hi" } });
    const out = json(await harness(dir, { git: async () => ({ ok: true, stdout: "README.md\0" }) }).handlers.startQuiz());
    expect(out.quizId).toBeNull();
  });
  it("returns state-invalid for an invalid state", async () => {
    const h = harness(await makeProject({ state: "nope" }));
    expect(await h.handlers.startQuiz()).toMatchObject({ ok: false, code: "state-invalid" });
  });
});

describe("submit_answer", () => {
  it("rejects none or several of choiceNumber, choiceText and text, and a bad schema", async () => {
    const h = harness(await makeProject());
    const started = json(await h.handlers.startQuiz());
    const base = { quizId: started.quizId, questionId: started.question.id };
    expect(await h.handlers.submitAnswer({ ...base })).toMatchObject({ ok: false, code: "invalid-input" });
    expect(await h.handlers.submitAnswer({ ...base, choiceNumber: 1, text: "x" })).toMatchObject({ ok: false, code: "invalid-input" });
    expect(await h.handlers.submitAnswer({ ...base, choiceNumber: 1, extra: 1 })).toMatchObject({ ok: false, code: "invalid-input" });
    expect(await h.handlers.submitAnswer({ ...base, choiceNumber: 1, choiceText: "x" })).toMatchObject({ ok: false, code: "invalid-input" });
  });
  // Changed Dec 2 after manual test: the agent showed choices 1-4 and sent the number as a 0-based `choiceIndex`.
  it("rejects the old 0-based choiceIndex with a message that names choiceNumber", async () => {
    const h = harness(await makeProject());
    const started = json(await h.handlers.startQuiz());
    const reply = await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, choiceIndex: 0 });
    expect(reply).toMatchObject({ ok: false, code: "invalid-input" });
    expect(reply.text).toContain("choiceNumber");
    expect(reply.text).toContain("choiceIndex is no longer accepted");
    // Nothing was recorded: the same question is still the current one.
    expect(json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, choiceNumber: 1 })).next.number).toBe(2);
  });
  it("grades the number the user saw: the last of the choices is the last choice, and choiceText gives the same result", async () => {
    const expected = structuralQuestions()[0] as QuizItem;
    if (expected.kind === "explain") throw new Error("expected a choice question");
    const lastNumber = expected.choices.length;
    const byNumber = harness(await makeProject());
    const startedA = json(await byNumber.handlers.startQuiz());
    const a = json(await byNumber.handlers.submitAnswer({ quizId: startedA.quizId, questionId: "q1", choiceNumber: lastNumber }));
    expect(a.result.correct).toBe(lastNumber - 1 === expected.answerIndex);
    const byText = harness(await makeProject());
    const startedB = json(await byText.handlers.startQuiz());
    const b = json(await byText.handlers.submitAnswer({ quizId: startedB.quizId, questionId: "q1", choiceText: expected.choices[lastNumber - 1] }));
    expect(b.result).toEqual(a.result);
    // A number above the choices and a text that is not a choice are rejected.
    const h = harness(await makeProject());
    const started = json(await h.handlers.startQuiz());
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: "q1", choiceNumber: lastNumber + 1 })).toMatchObject({ ok: false, code: "bad-answer" });
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: "q1", choiceText: "not a choice" })).toMatchObject({ ok: false, code: "bad-answer" });
  });
  it("names the current question for an out-of-order answer, and does not move on", async () => {
    const h = harness(await makeProject());
    const started = json(await h.handlers.startQuiz());
    const reply = await h.handlers.submitAnswer({ quizId: started.quizId, questionId: "other", choiceNumber: 1 });
    expect(reply).toEqual({ ok: false, code: "wrong-question", text: `seance: answer question ${started.question.id} first` });
    expect(json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, choiceNumber: 1 })).next.number).toBe(2);
  });
  it("returns unknown-quiz for an unknown id and bad-answer for a text answer to a choice question", async () => {
    const h = harness(await makeProject());
    const started = json(await h.handlers.startQuiz());
    expect(await h.handlers.submitAnswer({ quizId: "mq_ffffffffffffffff", questionId: "x", choiceNumber: 1 })).toMatchObject({ ok: false, code: "unknown-quiz" });
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, text: "words" })).toMatchObject({ ok: false, code: "bad-answer" });
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, choiceNumber: 10 })).toMatchObject({ ok: false, code: "bad-answer" });
  });
  it("grades an explain question by keywords and reveals its rubric after the answer", async () => {
    const explain: QuizItem = {
      id: "p0",
      concept: "data-flow",
      kind: "explain",
      prompt: "Explain what loadUser does with the id.",
      source: { path: "src/user-service.ts" },
      origin: "ai",
      rubric: { keyPoints: ["creates a UserService", "passes the id to findUser"], modelAnswer: "It makes a UserService and calls findUser." },
    };
    const state = { schemaVersion: 1, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["README.md"], questions: [explain] }, cards: {} };
    const dir = await makeProject({ state, files: { "README.md": "# hi" } });
    const h = harness(dir);
    const started = json(await h.handlers.startQuiz());
    expect(started.question).toMatchObject({ kind: "explain", choices: null });
    expect(JSON.stringify(started)).not.toMatch(/keyPoints|modelAnswer|creates a UserService/);
    const done = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: "q1", text: "it creates a UserService and passes the id to findUser" }));
    expect(done.result).toMatchObject({ kind: "explain", score: 100, keyPoints: ["creates a UserService", "passes the id to findUser"], modelAnswer: "It makes a UserService and calls findUser." });
    expect(done.final).toMatchObject({ score: 100, saved: true });
  });
  // Changed Dec 2 after manual test: a blank explain answer scores 0 with a fixed feedback and calls no grader.
  it("scores a blank or whitespace-only explain answer 0 with No answer was given.", async () => {
    const explain: QuizItem = {
      id: "p0",
      concept: "data-flow",
      kind: "explain",
      prompt: "Explain what loadUser does with the id.",
      source: { path: "src/user-service.ts" },
      origin: "ai",
      rubric: { keyPoints: ["creates a UserService", "passes the id to findUser"] },
    };
    for (const blank of ["", "   ", "\n\t \u00a0"]) {
      const state = { schemaVersion: 1, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["README.md"], questions: [explain] }, cards: {} };
      const h = harness(await makeProject({ state, files: { "README.md": "# hi" } }));
      const started = json(await h.handlers.startQuiz());
      const done = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: "q1", text: blank }));
      expect(done.result).toMatchObject({ kind: "explain", score: 0, feedback: "No answer was given." });
      expect(done.final).toMatchObject({ score: 0 });
    }
  });
});

/** WriteOps that count calls and pass them on. */
function spyOps(): { ops: Partial<WriteOps>; renames: string[] } {
  const renames: string[] = [];
  return {
    renames,
    ops: {
      rename: async (from, to) => {
        renames.push(to);
        await REAL_WRITE_OPS.rename(from, to);
      },
    },
  };
}

describe("a full quiz", () => {
  it("adds one card per wrong answer in a single write", async () => {
    const dir = await makeProject();
    const spy = spyOps();
    const h = harness(dir, { fs: spy.ops });
    const last = await playQuiz(h, [2, 4]);
    expect(last.next).toBeNull();
    expect(last.final).toMatchObject({ score: 60, passMark: 70, saved: true, cardsAdded: 2, cardsNotAdded: 0, firstReview: "2026-12-01" });
    expect(last.final.missedConcepts).toHaveLength(2);
    expect(spy.renames.filter((path) => path.endsWith("state.json"))).toHaveLength(1);
    const state = await readJson(dir);
    expect(SeanceStateSchema.safeParse(state).success).toBe(true);
    const expected = structuralQuestions();
    expect(Object.keys(state.cards).sort()).toEqual([cardKey(expected[1] as QuizItem), cardKey(expected[3] as QuizItem)].sort());
    expect(state.pendingQuiz.attempts).toBe(1);
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
  it("writes nothing for a quiz that is not finished", async () => {
    const dir = await makeProject();
    const before = await readFile(join(dir, STATE), "utf8");
    const spy = spyOps();
    const h = harness(dir, { fs: spy.ops });
    const started = json(await h.handlers.startQuiz());
    await h.handlers.submitAnswer({ quizId: started.quizId, questionId: started.question.id, choiceNumber: 1 });
    expect(spy.renames).toEqual([]);
    expect(await readFile(join(dir, STATE), "utf8")).toBe(before);
  });
  it("merges once when the state changes while saving", async () => {
    const dir = await makeProject();
    let edits = 0;
    const h = harness(dir, {
      fs: {
        writeFile: async (path, content) => {
          if (edits === 0) {
            edits += 1;
            const current = JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, unknown>;
            await writeFile(join(dir, STATE), JSON.stringify({ ...current, edited: 1 }, null, 2) + "\n");
          }
          await REAL_WRITE_OPS.writeFile(path, content);
        },
      },
    });
    const last = await playQuiz(h, [1]);
    expect(last.final).toMatchObject({ saved: true, cardsAdded: 1 });
    const state = await readJson(dir);
    expect(state.edited).toBe(1);
    expect(Object.keys(state.cards)).toHaveLength(1);
  });
  it("reports saved: false when the state changes twice", async () => {
    const dir = await makeProject();
    let edits = 0;
    const h = harness(dir, {
      fs: {
        writeFile: async (path, content) => {
          edits += 1;
          const current = JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, unknown>;
          await writeFile(join(dir, STATE), JSON.stringify({ ...current, edited: edits }, null, 2) + "\n");
          await REAL_WRITE_OPS.writeFile(path, content);
        },
      },
    });
    const last = await playQuiz(h, [1]);
    expect(last.final).toMatchObject({ saved: false, note: "changed during the quiz", score: 80 });
  });
  it("reports saved: false when the write fails", async () => {
    const dir = await makeProject();
    const h = harness(dir, { fs: { rename: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } } });
    const last = await playQuiz(h, [1]);
    expect(last.final).toMatchObject({ saved: false, note: "could not write .seance/state.json: EACCES" });
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
  it("reports saved: false when the state became invalid", async () => {
    const dir = await makeProject();
    const h = harness(dir);
    const started = json(await h.handlers.startQuiz());
    await writeFile(join(dir, STATE), "{ broken");
    let reply: Record<string, any> = {};
    let question = started.question;
    for (let n = 0; n < 5; n += 1) {
      reply = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: question.id, choiceNumber: 1 }));
      if (reply.next !== null) question = reply.next;
    }
    expect(reply.final).toMatchObject({ saved: false, note: "state-invalid" });
  });
  it("forgets a finished quiz", async () => {
    const dir = await makeProject();
    const h = harness(dir);
    const last = await playQuiz(h, []);
    expect(await h.handlers.submitAnswer({ quizId: last.quizId, questionId: last.questionId, choiceNumber: 1 })).toMatchObject({ ok: false, code: "unknown-quiz" });
  });
});

describe("safety", () => {
  it("never calls fetch and never writes to stdout, and logs one line per call without answers", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const stdout = vi.spyOn(process.stdout, "write");
    const dir = await makeProject({ extra: { "PROJECT.md": "# P\n", "DECISIONS.md": "## 2026-12-01 Task 1: T\n- Chose: a\n- Why: b\n" } });
    const h = harness(dir);
    await h.handlers.getProjectContext();
    await h.handlers.getDueReviews();
    await h.handlers.getDecisions({});
    await playQuiz(h, [1]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(h.errLines).toHaveLength(3 + 1 + 5);
    expect(h.errLines.every((line) => /^seance mcp: [a-z_]+ (ok|[a-z-]+) \d+ms$/.test(line))).toBe(true);
  });
  it("turns a throw into the internal error and logs only the error name", async () => {
    const dir = await makeProject();
    const h = harness(dir, { randomId: () => "bad id with secret" });
    const reply = await h.handlers.startQuiz();
    expect(reply).toEqual({ ok: false, code: "internal", text: "seance: internal error" });
    expect(h.errLines).toEqual(["seance mcp: start_quiz internal 0ms (RangeError)"]);
  });
});

// ---- changed after review ----

const ASYNC_SOURCE = [
  "export async function fetchReport(id: string): Promise<string> { return id; }",
  "export async function syncAll(): Promise<void> {}",
  "export function formatName(name: string): string { return name; }",
  "export function parseId(raw: string): number { return Number(raw); }",
  "export function titleCase(text: string): string { return text; }",
].join("\n");

/** Every string in a tool result except the choice lists, the map summary and the reveal of an accepted answer. */
function collectStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const entry of value) collectStrings(entry, into);
  else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) if (key !== "choices" && key !== "summary" && key !== "result") collectStrings(entry, into);
  }
  return into;
}

describe("opaque question ids (changed after review)", () => {
  it("leaks neither the internal id nor the correct choice of an async-pick question in start_quiz, next questions or errors", async () => {
    const files = { "src/jobs.ts": ASYNC_SOURCE };
    const map = buildStructureMap([{ path: "src/jobs.ts", content: ASYNC_SOURCE }]);
    const expected = generateStructuralQuestions(map, { count: 5, seed: SEED, attempt: 0 }).map((q) => ({ ...q, origin: "structural" }) as QuizItem);
    expect(expected.some((item) => item.id.startsWith("async-pick:"))).toBe(true); // the test is not empty
    const state = { schemaVersion: 1, pendingQuiz: { id: PENDING_ID, createdAt: "2026-11-29T09:00:00.000Z", commit: null, uncommitted: true, files: ["src/jobs.ts"], questions: [] }, cards: {} };
    const h = harness(await makeProject({ files, state }));
    const started = json(await h.handlers.startQuiz());
    expect(started.questionCount).toBe(expected.length);
    let reply: Record<string, any> = started;
    for (const [index, item] of expected.entries()) {
      // What the caller sees for this question: opaque id, and no internal id or correct choice outside the choice list.
      const shown = (index === 0 ? reply.question : reply.next) as { id: string; prompt: string };
      expect(shown.id).toBe(`q${index + 1}`);
      const correct = item.kind === "explain" ? "" : (item.choices[item.answerIndex] ?? "");
      const strings = collectStrings(reply);
      expect(strings).not.toContain(correct);
      for (const other of expected) for (const text of strings) expect(text).not.toContain(other.id);
      // A short answer such as "1" is inside any id, so the containment check is only for function names.
      if (item.id.startsWith("async-pick:") && !shown.prompt.includes(correct)) for (const text of strings) expect(text).not.toContain(correct);
      // The error for the internal id names only the opaque id.
      const wrong = await h.handlers.submitAnswer({ quizId: started.quizId, questionId: item.id, choiceNumber: 1 });
      expect(wrong).toEqual({ ok: false, code: "wrong-question", text: `seance: answer question q${index + 1} first` });
      reply = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: `q${index + 1}`, choiceNumber: 1 }));
    }
    expect(reply.next).toBeNull();
  });
});
describe("a failed finish can be retried (changed after review)", () => {
  it("keeps the quiz at its last question when the finish step throws, then saves on the retry", async () => {
    const dir = await makeProject();
    let armed = -1; // when 0 or more, counts clock reads; the third one (inside the finish step) throws
    const spy = spyOps();
    const h = harness(dir, {
      fs: spy.ops,
      now: () => {
        if (armed >= 0) {
          armed += 1;
          if (armed === 3) throw new Error("clock failed");
        }
        return NOW;
      },
    });
    const expected = structuralQuestions();
    const started = json(await h.handlers.startQuiz());
    for (let number = 1; number < expected.length; number += 1) {
      json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: `q${number}`, choiceNumber: 1 }));
    }
    const lastId = `q${expected.length}`;
    armed = 0;
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: lastId, choiceNumber: 1 })).toMatchObject({ ok: false, code: "internal" });
    armed = -1;
    expect(spy.renames).toEqual([]); // nothing written by the failed call
    const retry = json(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: lastId, choiceNumber: 1 }));
    expect(retry.final).toMatchObject({ saved: true });
    expect(spy.renames.filter((path) => path.endsWith("state.json"))).toHaveLength(1);
    expect(await h.handlers.submitAnswer({ quizId: started.quizId, questionId: lastId, choiceNumber: 1 })).toMatchObject({ ok: false, code: "unknown-quiz" });
  });
});