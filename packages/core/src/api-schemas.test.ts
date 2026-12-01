// Tests for api-schemas.ts: the issue paths of bad bodies (H5, H9) and property P2 (a body that passes never makes buildStructureMap throw).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  API_LIMITS,
  GradeRequestSchema,
  GradeResponseSchema,
  QuizRequestSchema,
  QuizResponseSchema,
  SERVED_BY_GRADE,
  SERVED_BY_QUIZ,
  StructureRequestSchema,
  StructureResponseSchema,
} from "./api-schemas.js";
import { firstIssuePath } from "./seance-config.js";
import { buildStructureMap } from "./structure-map.js";
import { fixtureMap } from "./test-support/ai-fixtures.js";

const FILES = [{ path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }\n" }];

const explainItem = {
  id: "ai:explain:0",
  kind: "explain",
  concept: "data-flow",
  prompt: "Explain what `add` does.",
  origin: "ai",
  source: { path: "src/math.ts", line: 1 },
  rubric: { keyPoints: ["adds two numbers", "returns the sum"], modelAnswer: "It adds." },
};
const mcqItem = {
  id: "s:1",
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  origin: "structural",
  source: { path: "src/math.ts", line: 1 },
  choices: ["src/math.ts", "src/index.ts"],
  answerIndex: 0,
};

/** The path text of the first issue, or "ok" when the body passes. */
function quizIssue(body: unknown): string {
  const result = QuizRequestSchema.safeParse(body);
  return result.success ? "ok" : firstIssuePath(result.error);
}

describe("request schemas: issue paths", () => {
  it("accepts a normal quiz request with and without seed and attempt", () => {
    expect(quizIssue({ files: FILES })).toBe("ok");
    expect(quizIssue({ files: FILES, seed: 7, attempt: 2 })).toBe("ok");
  });

  it("H5: an empty files list fails at files", () => {
    expect(quizIssue({ files: [] })).toBe("files");
  });

  it("H5: an unknown key fails at the root", () => {
    expect(quizIssue({ files: FILES, extra: 1 })).toBe("(root)");
  });

  it("H5: a repeated path after normalising fails at files.1.path", () => {
    const files = [
      { path: "a.ts", content: "" },
      { path: "./a.ts", content: "" },
    ];
    expect(quizIssue({ files })).toBe("files.1.path");
    expect(StructureRequestSchema.safeParse({ files }).success).toBe(false);
  });

  it("an empty path after normalising fails at files.0.path", () => {
    expect(quizIssue({ files: [{ path: "./", content: "" }] })).toBe("files.0.path");
  });

  it("rejects control characters in a path, 51 files, a too long path and out-of-range numbers", () => {
    expect(quizIssue({ files: [{ path: "a\u0000.ts", content: "" }] })).toBe("files.0.path");
    expect(quizIssue({ files: Array.from({ length: 51 }, (_, i) => ({ path: `f${i}.ts`, content: "" })) })).toBe("files");
    expect(quizIssue({ files: [{ path: "a".repeat(301), content: "" }] })).toBe("files.0.path");
    expect(quizIssue({ files: FILES, seed: -1 })).toBe("seed");
    expect(quizIssue({ files: FILES, seed: 4_294_967_296 })).toBe("seed");
    expect(quizIssue({ files: FILES, attempt: 1.5 })).toBe("attempt");
    expect(quizIssue({ files: FILES, attempt: 1_001 })).toBe("attempt");
  });

  it("rejects a file with an unknown key and content that is not a string", () => {
    expect(quizIssue({ files: [{ path: "a.ts", content: "", more: 1 }] })).toBe("files.0");
    expect(quizIssue({ files: [{ path: "a.ts", content: 5 }] })).toBe("files.0.content");
  });

  it("H9: a grade request needs an explain item and a short answer", () => {
    expect(GradeRequestSchema.safeParse({ item: explainItem, answer: "it adds" }).success).toBe(true);
    const mcq = GradeRequestSchema.safeParse({ item: mcqItem, answer: "x" });
    expect(mcq.success ? "ok" : firstIssuePath(mcq.error)).toBe("item.kind");
    const long = GradeRequestSchema.safeParse({ item: explainItem, answer: "a".repeat(2_001) });
    expect(long.success ? "ok" : firstIssuePath(long.error)).toBe("answer");
  });

  it("a grade request with a broken item fails inside item", () => {
    const result = GradeRequestSchema.safeParse({ item: { kind: "explain" }, answer: "x" });
    expect(result.success ? "ok" : firstIssuePath(result.error).startsWith("item")).toBe(true);
  });
});

describe("response schemas", () => {
  it("accepts a quiz reply and rejects an unknown servedBy or more than 10 questions", () => {
    expect(QuizResponseSchema.safeParse({ questions: [], servedBy: "gemini", model: "m" }).success).toBe(true);
    expect(QuizResponseSchema.safeParse({ questions: [], servedBy: "keyword" }).success).toBe(false);
    expect(QuizResponseSchema.safeParse({ questions: Array(11).fill({}), servedBy: "structural" }).success).toBe(false);
    expect(QuizResponseSchema.safeParse({ questions: [], servedBy: "evil" }).success).toBe(false);
  });

  it("accepts a grade reply and rejects a score outside 0..1 or a long feedback", () => {
    const ok = { score: 0.5, feedback: "fine", rough: false, servedBy: "nvidia" };
    expect(GradeResponseSchema.safeParse(ok).success).toBe(true);
    expect(GradeResponseSchema.safeParse({ ...ok, score: 1.1 }).success).toBe(false);
    expect(GradeResponseSchema.safeParse({ ...ok, feedback: "x".repeat(501) }).success).toBe(false);
    expect(GradeResponseSchema.safeParse({ ...ok, servedBy: "structural" }).success).toBe(false);
  });

  it("a structure reply holds a map", () => {
    expect(StructureResponseSchema.safeParse({ map: fixtureMap }).success).toBe(true);
    expect(StructureResponseSchema.safeParse({}).success).toBe(false);
  });

  it("lists the served-by values", () => {
    expect(SERVED_BY_QUIZ).toContain("structural");
    expect(SERVED_BY_GRADE).toContain("keyword");
    expect(API_LIMITS.maxBodyBytes).toBe(102_400);
  });
});

describe("P2: a request that passes never makes buildStructureMap throw", () => {
  const arbFile = fc.record({ path: fc.string({ maxLength: 40 }), content: fc.string({ unit: "binary", maxLength: 300 }) });
  const arbBody = fc.oneof(
    fc.jsonValue(),
    fc.record({ files: fc.array(arbFile, { maxLength: 8 }) }),
    fc.record({ files: fc.array(arbFile, { maxLength: 8 }), seed: fc.integer({ min: 0, max: 4_294_967_295 }), attempt: fc.integer({ min: 0, max: 1_000 }) }),
    fc.record({ files: fc.array(fc.record({ path: fc.constantFrom("a.ts", "./a.ts", "a\\b.ts", "a/b.ts", "/a.ts", ".", "./", "a//b.ts"), content: fc.string({ maxLength: 20 }) }), { maxLength: 4 }) }),
  );

  it("holds for generated bodies", () => {
    fc.assert(
      fc.property(arbBody, (body) => {
        const result = QuizRequestSchema.safeParse(body);
        if (!result.success) return;
        if (new TextEncoder().encode(JSON.stringify(body)).length > API_LIMITS.maxBodyBytes) return;
        expect(() => buildStructureMap(result.data.files)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });

  it("holds for a body padded to the cap with multi-byte text", () => {
    const content = "é".repeat(50_000); // 100 000 bytes of content
    const body = { files: [{ path: "a.ts", content }] };
    const result = QuizRequestSchema.safeParse(body);
    expect(result.success).toBe(true);
    if (result.success && new TextEncoder().encode(JSON.stringify(body)).length <= API_LIMITS.maxBodyBytes) {
      expect(() => buildStructureMap(result.data.files)).not.toThrow();
    }
  });
});
describe("QuizRequestSchema decision field (Task 13)", () => {
  it("accepts a decision of 1 to 4 096 characters and rejects 4 097 and an empty string", () => {
    expect(quizIssue({ files: FILES, decision: "x" })).toBe("ok");
    expect(quizIssue({ files: FILES, decision: "x".repeat(4_096) })).toBe("ok");
    expect(quizIssue({ files: FILES, decision: "x".repeat(4_097) })).toBe("decision");
    expect(quizIssue({ files: FILES, decision: "" })).toBe("decision");
  });
  it("rejects a decision that is not a string, and still rejects unknown keys", () => {
    expect(quizIssue({ files: FILES, decision: { chose: "x" } })).toBe("decision");
    expect(quizIssue({ files: FILES, decision: 5 })).toBe("decision");
    expect(quizIssue({ files: FILES, entry: "x" })).not.toBe("ok");
  });
  it("a body without decision still passes", () => {
    expect(quizIssue({ files: FILES, seed: 1, attempt: 0 })).toBe("ok");
  });
});
