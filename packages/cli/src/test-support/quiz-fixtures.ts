// Test helper (not part of the build) for the quiz and review tests: the core fixture project as files, a valid AI reply for it,
// a fake AI client factory that records its calls, and a scripted Prompter. Nothing here touches the network or a terminal.
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClientFactory } from "@seance/ai";
import { PromptCancelled, type Prompter } from "../prompter.js";

const FIXTURE_NAMES = ["index.ts", "logger.ts", "math.ts", "user-service.ts"];

/** `src/<name>` -> text of packages/core/fixtures/project/src/<name> with LF line endings. */
export function fixtureSources(): Record<string, string> {
  const root = fileURLToPath(new URL("../../../core/fixtures/project/src/", import.meta.url));
  return Object.fromEntries(FIXTURE_NAMES.map((name) => [`src/${name}`, readFileSync(root + name, "utf8").replace(/\r\n/g, "\n")]));
}

/** A new empty temporary folder. The caller removes it. */
export function makeTempDir(prefix = "seance-quiz-test-"): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Writes files (POSIX relative path -> text) under `dir`. */
export async function writeFiles(dir: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, ...path.split("/"));
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, text, "utf8");
  }
}

/** AI questions that pass every check against the fixture map: 3 mcq, 1 what-if, 1 explain. */
export function validAiQuestions(): Record<string, unknown>[] {
  return [
    { kind: "mcq", concept: "exports", prompt: "Which file exports `add`?", choices: ["src/math.ts", "src/logger.ts", "src/index.ts"], answer: "src/math.ts", refs: ["add"], source: { path: "src/math.ts", line: 2 } },
    { kind: "mcq", concept: "imports", prompt: "Which function does `src/user-service.ts` import from `./logger`?", choices: ["log", "add", "square"], answer: "log", refs: ["src/user-service.ts", "log"], source: { path: "src/user-service.ts", line: 2 } },
    { kind: "mcq", concept: "classes", prompt: "Which of these is a method of `UserService`?", choices: ["findUser", "add", "loadUser"], answer: "findUser", refs: ["UserService"], source: { path: "src/user-service.ts", line: 3 } },
    {
      kind: "what-if",
      concept: "error-handling",
      prompt: "What happens to a failure inside `findUser` when `loadUser` calls it?",
      choices: ["The error reaches the caller of loadUser", "loadUser quietly returns null"],
      answer: "The error reaches the caller of loadUser",
      refs: ["findUser"],
      source: { path: "src/user-service.ts", line: 5 },
    },
    {
      kind: "explain",
      concept: "data-flow",
      prompt: "Explain what `loadUser` does with the id it receives.",
      refs: ["loadUser"],
      source: { path: "src/user-service.ts", line: 13 },
      rubric: { keyPoints: ["creates a UserService", "passes the id to findUser", "returns the result of findUser"], modelAnswer: "It makes a UserService and returns what findUser gives back for the id." },
    },
  ];
}

/** An env with fake keys for Gemini only. */
export const FAKE_KEY_ENV = { GEMINI_API_KEY: "test-key-gemini", GEMINI_MODEL: "test-model-gemini" } as const;

export interface FakeAi {
  factory: ClientFactory;
  /** One entry per `complete` call: what it was (`quiz` or `grade`) and the text of its messages. */
  calls: { kind: "quiz" | "grade"; text: string }[];
  /** How many times the factory built a client. */
  clients: number;
}

/**
 * A fake provider. A quiz request gets `quizReply`, a grade request (its prompt has `<student_answer>`) gets `gradeReply`.
 * `onCall` runs at the start of every call, so a test can note its order against printed lines.
 */
export function fakeAi(replies: { quizReply?: string; gradeReply?: string }, onCall?: (kind: "quiz" | "grade") => void): FakeAi {
  const fake: FakeAi = {
    calls: [],
    clients: 0,
    factory: () => {
      fake.clients += 1;
      return {
        complete: async (request) => {
          const text = request.messages.map((message) => message.content).join("\n");
          const kind = text.includes("<student_answer>") ? "grade" : "quiz";
          onCall?.(kind);
          fake.calls.push({ kind, text });
          return (kind === "quiz" ? replies.quizReply : replies.gradeReply) ?? "";
        },
      };
    },
  };
  return fake;
}

/** What a scripted prompter was asked. */
export interface Asked {
  kind: "select" | "text";
  id: string;
  message: string;
  choices: string[]; // choice names (select only)
  values: string[]; // choice values (select only)
}

/** Return this from the script to make the prompt throw `PromptCancelled` (Ctrl+C). */
export const CANCEL = Symbol("cancel");

/** A Prompter that answers from a function and records every question. */
export function scriptedPrompter(decide: (asked: Asked, index: number) => string | typeof CANCEL): { prompter: Prompter; asked: Asked[] } {
  const asked: Asked[] = [];
  const answer = (entry: Asked): string => {
    asked.push(entry);
    const reply = decide(entry, asked.length - 1);
    if (reply === CANCEL) throw new PromptCancelled();
    return reply;
  };
  const prompter: Prompter = {
    text: async (q) => answer({ kind: "text", id: q.id, message: q.message, choices: [], values: [] }),
    select: async <T extends string>(q: { id: string; message: string; choices: { value: T; name: string }[] }) =>
      answer({ kind: "select", id: q.id, message: q.message, choices: q.choices.map((c) => c.name), values: q.choices.map((c) => c.value) }) as T,
  };
  return { prompter, asked };
}
