// Tests for the inquirer adapter's cancel mapping. The real prompts need a terminal and are not run here.
import { describe, expect, it } from "vitest";
import { PromptCancelled, mapPromptError } from "./prompter.js";

describe("mapPromptError", () => {
  it("turns inquirer's ExitPromptError (Ctrl+C) into PromptCancelled", () => {
    const cancel = new Error("User force closed the prompt");
    cancel.name = "ExitPromptError";
    expect(mapPromptError(cancel)).toBeInstanceOf(PromptCancelled);
  });

  it("passes every other error on unchanged", () => {
    const other = new Error("boom");
    expect(mapPromptError(other)).toBe(other);
    expect(mapPromptError("text")).toBe("text");
  });
});
