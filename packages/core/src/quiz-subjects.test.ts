// Tests for quiz-subjects.ts: what a question is about and dropping a second question about the same (concept, name) (changed Dec 2 after manual test).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dropRepeatedSubjects, normalizeSubject, subjectKey, subjectOf } from "./quiz-subjects.js";

const q = (concept: string, prompt: string) => ({ concept: concept as never, prompt });

describe("subjectOf", () => {
  it("is the first backticked name that is not a file path", () => {
    expect(subjectOf(q("call-graph", "In `src/store.js`, which function calls `getDefaultStore`?"))).toBe("getdefaultstore");
    expect(subjectOf(q("exports", "Which file exports `add`?"))).toBe("add");
    expect(subjectOf(q("parameters", "How many parameters does `Todo.save` in `src/todo.js` take?"))).toBe("todo.save");
    expect(subjectOf(q("classes", "Which of these is a method of class `UserService`?"))).toBe("userservice");
  });
  it("ignores call parentheses and skips paths with a slash or a source extension", () => {
    expect(subjectOf(q("call-graph", "Does `save()` write to `data/todos.json`?"))).toBe("save");
    expect(subjectOf(q("exports", "Is `index.ts` or `add` exported?"))).toBe("add");
  });
  it("has no subject when the prompt names only paths or nothing", () => {
    expect(subjectOf(q("async-functions", "In `src/a.ts`, which function is async?"))).toBeUndefined();
    expect(subjectOf(q("data-flow", "Explain what the code does."))).toBeUndefined();
    expect(subjectOf(q("data-flow", "An unclosed `span"))).toBeUndefined();
  });
  it("treats this.method, method() and a different case as the same subject", () => {
    for (const name of ["this.save", "save()", "SAVE", " save ", "this.save(1)"]) expect(normalizeSubject(name)).toBe("save");
  });
  // Changed Dec 2 after review: two classes with a `save` method are two subjects.
  it("keeps the Class. prefix, so Todo.save and User.save differ, and does not split module names", () => {
    expect(normalizeSubject("Todo.save")).toBe("todo.save");
    expect(normalizeSubject("User.save()")).toBe("user.save");
    expect(normalizeSubject("Todo.save")).not.toBe(normalizeSubject("User.save"));
    expect(normalizeSubject("socket.io")).toBe("socket.io");
    expect(subjectOf(q("imports", "Which file imports `socket.io`?"))).toBe("socket.io");
    const todo = q("parameters", "How many parameters does `Todo.save` take?");
    const user = q("parameters", "How many parameters does `User.save` take?");
    expect(dropRepeatedSubjects([todo, user])).toEqual([todo, user]);
  });
});

describe("subjectKey and dropRepeatedSubjects", () => {
  it("matches the same concept and subject, whatever the rest of the prompt says", () => {
    const fromAi = q("call-graph", "Which function calls `getDefaultStore`?");
    const structural = q("call-graph", "In `src/store.js`, which function calls `getDefaultStore`?");
    expect(subjectKey(fromAi)).toBe(subjectKey(structural));
    expect(dropRepeatedSubjects([fromAi, structural])).toEqual([fromAi]);
  });
  it("keeps the same name under another concept, and questions without a subject", () => {
    const items = [q("call-graph", "Which calls `add`?"), q("exports", "Which file exports `add`?"), q("async-functions", "Which is async in `a.ts`?"), q("async-functions", "Which is async in `b.ts`?")];
    expect(dropRepeatedSubjects(items)).toEqual(items);
  });
  it("keeps the first of a group, in order, and never reorders (property)", () => {
    const arbItem = fc.record({
      concept: fc.constantFrom("call-graph", "exports", "classes"),
      name: fc.constantFrom("a", "b", "c", "d"),
    });
    fc.assert(
      fc.property(fc.array(arbItem, { maxLength: 12 }), (list) => {
        const items = list.map((entry) => q(entry.concept, `Which one is \`${entry.name}\`?`));
        const kept = dropRepeatedSubjects(items);
        const keys = kept.map((item) => subjectKey(item));
        expect(new Set(keys).size).toBe(keys.length);
        expect(kept.every((item) => items.includes(item))).toBe(true);
        expect(kept.map((item) => items.indexOf(item))).toEqual([...kept.map((item) => items.indexOf(item))].sort((a, b) => a - b));
        expect(dropRepeatedSubjects(kept)).toEqual(kept); // idempotent
      }),
    );
  });
});
