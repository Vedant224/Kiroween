// Tests for gradeAnswer: a blank answer is scored 0 here and never reaches the API (changed Dec 2 after manual test).
import { describe, expect, it, vi } from "vitest";
import type { QuizItem } from "@seance/core";
import { gradeAnswer } from "./grade-answer.js";

const EXPLAIN = {
  kind: "explain",
  id: "q2",
  concept: "data-flow",
  prompt: "Explain what `add` returns.",
  source: { path: "src/math.ts", line: 1 },
  origin: "ai",
  rubric: { keyPoints: ["adds the two numbers", "returns the sum"] },
} satisfies QuizItem;

describe("gradeAnswer with a blank answer", () => {
  it("scores 0 with No answer was given. and makes no request", async () => {
    for (const blank of ["", "   ", "\n\t", "\u00a0\u200b"]) {
      const fake = vi.fn(async () => new Response("{}", { status: 200 }));
      const result = await gradeAnswer(EXPLAIN, blank, { fetch: fake as unknown as typeof fetch });
      expect(fake).not.toHaveBeenCalled();
      expect(result).toEqual({ score: 0, rough: false, feedback: "No answer was given.", gradedBy: { servedBy: "keyword", local: true } });
    }
  });
  it("still asks the API for a real answer", async () => {
    const fake = vi.fn(async () => new Response(JSON.stringify({ score: 0.5, feedback: "Half.", servedBy: "gemini", rough: false }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const result = await gradeAnswer(EXPLAIN, "it adds the two numbers", { fetch: fake as unknown as typeof fetch });
    expect(fake).toHaveBeenCalledTimes(1);
    expect(result.score).toBe(0.5);
  });
});