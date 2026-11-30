// H12: the `config` of the three function entry files (paths and the platform rate limits of D2). The test lives here, not in
// netlify/functions/, because Netlify would deploy every file of that folder as a function.
import { describe, expect, it } from "vitest";
import { config as gradeConfig } from "../functions/grade.js";
import { config as quizConfig } from "../functions/quiz.js";
import { config as structureConfig } from "../functions/structure.js";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

describe("H12: function config", () => {
  it("quiz: 6 requests per 60 s per IP and domain", () => {
    expect(quizConfig).toEqual({ path: "/api/quiz", rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] } });
  });

  it("grade: 20 requests per 60 s per IP and domain", () => {
    expect(gradeConfig).toEqual({ path: "/api/grade", rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] } });
  });

  it("structure: a path and no platform rule", () => {
    expect(structureConfig).toEqual({ path: "/api/structure" });
  });

  it("the functions folder holds only the three entry files", () => {
    const folder = fileURLToPath(new URL("../functions/", import.meta.url));
    expect(readdirSync(folder).sort()).toEqual(["grade.ts", "quiz.ts", "structure.ts"]);
  });

  it("each entry file exports a handler function", async () => {
    for (const load of [() => import("../functions/grade.js"), () => import("../functions/quiz.js"), () => import("../functions/structure.js")]) {
      expect(typeof (await load()).default).toBe("function");
    }
  });
});
