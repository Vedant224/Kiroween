// Test helper (not part of the build): the fixture project's structure map and a valid AI quiz reply for it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildStructureMap, type SourceFile } from "../structure-map.js";

// Reads packages/core/fixtures/project/src/*.ts as `src/<name>` with LF line endings, so snapshots match on every OS (tests may do I/O; the core module may not).
// The same loader and questions exist in packages/ai/src/test-support/fixture.ts (kept apart on purpose: ai tests import core only through its dist).
function loadFixtureProject(): SourceFile[] {
  const names = ["index.ts", "logger.ts", "math.ts", "user-service.ts"];
  const root = fileURLToPath(new URL("../../fixtures/project/src/", import.meta.url));
  return names.map((name) => ({ path: `src/${name}`, content: readFileSync(root + name, "utf8").replace(/\r\n/g, "\n") }));
}

export const fixtureFiles: SourceFile[] = loadFixtureProject();
export const fixtureMap = buildStructureMap(fixtureFiles);

/** Questions that pass every check against `fixtureMap`: 3 mcq, 1 what-if, 1 explain. */
export function validQuestions(): Record<string, unknown>[] {
  return [
    {
      kind: "mcq",
      concept: "exports",
      prompt: "Which file exports `add`?",
      choices: ["src/math.ts", "src/logger.ts", "src/index.ts"],
      answer: "src/math.ts",
      refs: ["add"],
      source: { path: "src/math.ts", line: 2 },
    },
    {
      kind: "mcq",
      concept: "imports",
      prompt: "Which function does `src/user-service.ts` import from `./logger`?",
      choices: ["log", "add", "square"],
      answer: "log",
      refs: ["src/user-service.ts", "log"],
      source: { path: "src/user-service.ts", line: 2 },
    },
    {
      kind: "mcq",
      concept: "classes",
      prompt: "Which of these is a method of `UserService`?",
      choices: ["findUser", "add", "loadUser"],
      answer: "findUser",
      refs: ["UserService"],
      source: { path: "src/user-service.ts", line: 3 },
    },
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
      rubric: {
        keyPoints: ["creates a UserService", "passes the id to findUser", "returns the result of findUser"],
        modelAnswer: "It makes a UserService and returns what findUser gives back for the id.",
      },
    },
  ];
}

export function validQuizJson(questions: unknown[] = validQuestions()): unknown {
  return { questions };
}
