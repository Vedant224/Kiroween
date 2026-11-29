// Test helper (not part of the build): the core fixture project, its structure map, and AI replies for it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildStructureMap } from "@seance/core";
import type { QuizItem, SourceFile } from "@seance/core";
import { checkAiQuiz } from "@seance/core";
import type { Contents } from "./fake-client.js";

// Reads packages/core/fixtures/project/src/*.ts as `src/<name>` with LF line endings.
// Same loader and questions as packages/core/src/test-support/ai-fixtures.ts (kept apart on purpose: ai tests import core only through its dist).
function loadFixtureProject(): SourceFile[] {
  const names = ["index.ts", "logger.ts", "math.ts", "user-service.ts"];
  const root = fileURLToPath(new URL("../../../core/fixtures/project/src/", import.meta.url));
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

/** The reply texts for a quiz request. */
export const QUIZ_CONTENTS: Contents = {
  success: JSON.stringify({ questions: validQuestions() }),
  zodFail: '{"questions":"nope"}',
  semanticFail: '{"questions":[]}',
};

function contentsWith(questions: unknown[]): Contents {
  return { ...QUIZ_CONTENTS, success: JSON.stringify({ questions }) };
}

/**
 * Different quiz replies for the properties: a full quiz, partial quizzes (4 and 3 valid questions, to be topped up),
 * a reply with invalid items mixed in, and one with a single valid question that no provider can serve (`usable: false`).
 */
export const QUIZ_VARIANTS: { name: string; usable: boolean; contents: Contents }[] = (() => {
  const q = validQuestions();
  const ghost = { ...q[0], prompt: "Does `add` call `deleteUser`?" };
  const badAnswer = { ...q[1], answer: "not a choice" };
  const noRubric = { ...q[4], rubric: undefined };
  return [
    { name: "full", usable: true, contents: QUIZ_CONTENTS },
    { name: "four valid", usable: true, contents: contentsWith(q.slice(0, 4)) },
    { name: "three valid", usable: true, contents: contentsWith([q[0], q[1], q[4]]) },
    { name: "invalid items mixed in", usable: true, contents: contentsWith([ghost, badAnswer, noRubric, ...q]) },
    { name: "one valid", usable: false, contents: contentsWith([q[0]]) },
  ];
})();

/** The reply texts for a grade request: the model says key points 0, 1 and 2 are covered. */
export const GRADE_CONTENTS: Contents = {
  success: '{"covered":[0,1,2],"feedback":"Good explanation."}',
  zodFail: '{"score":1}',
  semanticFail: '{"covered":[],"feedback":""}', // checkGrade has no semantic failure, so this is a valid grade of 0
};

/** The explain question of the fixture quiz, as `generateQuiz` would return it. */
export function explainQuestion(): QuizItem {
  const result = checkAiQuiz({ questions: validQuestions() }, fixtureMap, { seed: 0, attempt: 0 });
  const item = result.ok ? result.value.find((q) => q.kind === "explain") : undefined;
  if (!item) throw new Error("the fixture quiz must contain an explain question");
  return item;
}
