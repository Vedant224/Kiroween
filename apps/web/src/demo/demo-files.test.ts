// Test X13: the demo files fit the API request schemas and the body cap, and the demo PROJECT.md is small.
import { API_LIMITS, AUTO_END, AUTO_START, QuizRequestSchema, StructureRequestSchema } from "@seance/core";
import { describe, expect, it } from "vitest";
import { DEMO_FILES, DEMO_PROJECT_MD } from "./demo-files.js";

describe("demo files (X13)", () => {
  it("has the four fixture files", () => {
    expect(DEMO_FILES.map((file) => file.path)).toEqual(["src/index.ts", "src/logger.ts", "src/math.ts", "src/user-service.ts"]);
    for (const file of DEMO_FILES) {
      expect(file.content.length).toBeGreaterThan(50);
      expect(file.content).not.toContain("\r");
    }
  });

  it("passes the request schemas and the body cap", () => {
    expect(StructureRequestSchema.safeParse({ files: DEMO_FILES }).success).toBe(true);
    const quizBody = { files: DEMO_FILES, seed: API_LIMITS.maxSeed, attempt: API_LIMITS.maxAttempt };
    expect(QuizRequestSchema.safeParse(quizBody).success).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(quizBody)).length).toBeLessThanOrEqual(API_LIMITS.maxBodyBytes);
  });

  it("has a PROJECT.md of at most 4 KB with the auto markers", () => {
    expect(new TextEncoder().encode(DEMO_PROJECT_MD).length).toBeLessThanOrEqual(4_096);
    expect(DEMO_PROJECT_MD.indexOf(AUTO_START)).toBeGreaterThan(-1);
    expect(DEMO_PROJECT_MD.indexOf(AUTO_END)).toBeGreaterThan(DEMO_PROJECT_MD.indexOf(AUTO_START));
  });
});
