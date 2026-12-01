// Tests for api-client.ts: examples E5, E6, E7 and properties P7, P8, P9. Also checks that a hosted source is accepted in saved progress.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fitQuizFiles, parseApiUrl, parseGradeResponse, parseQuizResponse } from "./api-client.js";
import { QuizProgressSchema } from "./quiz-cards.js";

const question = (path: string, id = path) => ({
  id: `s:${id}`,
  kind: "mcq",
  concept: "exports",
  prompt: "Which file exports `add`?",
  origin: "structural",
  source: { path, line: 1 },
  choices: ["src/a.ts", "src/b.ts"],
  answerIndex: 0,
});

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

describe("fitQuizFiles (E5)", () => {
  it("keeps the files that fit under the cap", () => {
    const files = [0, 1, 2].map((i) => ({ path: `a${i}.ts`, content: "a".repeat(40_000) }));
    const fit = fitQuizFiles(files, { seed: 0, attempt: 0 });
    expect(fit.files.map((f) => f.path)).toEqual(["a0.ts", "a1.ts"]);
    expect(fit.dropped).toBe(1);
  });

  it("returns nothing for nothing", () => {
    expect(fitQuizFiles([], { seed: 0, attempt: 0 })).toEqual({ files: [], dropped: 0 });
  });

  it("keeps no file when the first one alone is too big", () => {
    const fit = fitQuizFiles([{ path: "a.ts", content: "a".repeat(200) }], { seed: 0, attempt: 0 }, 100);
    expect(fit).toEqual({ files: [], dropped: 1 });
  });
});

describe("parseApiUrl (E6)", () => {
  it("accepts https and loopback http and returns the origin", () => {
    expect(parseApiUrl("https://seance.netlify.app")?.href).toBe("https://seance.netlify.app/");
    expect(parseApiUrl("https://seance.netlify.app/")?.origin).toBe("https://seance.netlify.app");
    expect(parseApiUrl("http://localhost:8888")?.origin).toBe("http://localhost:8888");
    expect(parseApiUrl("http://127.0.0.1:8888")?.origin).toBe("http://127.0.0.1:8888");
    expect(parseApiUrl("http://[::1]:8888")?.origin).toBe("http://[::1]:8888");
    expect(parseApiUrl("  https://seance.netlify.app  ")?.origin).toBe("https://seance.netlify.app");
  });

  it("rejects everything else", () => {
    for (const bad of ["http://example.com", "https://u:p@x.app", "https://x.app/api", "https://x.app/?a=1", "https://x.app/#a", "ftp://x", "", "  ", "not a url", undefined]) {
      expect(parseApiUrl(bad)).toBeUndefined();
    }
  });
});

describe("parseQuizResponse (E7)", () => {
  it("keeps only questions about a sent file", () => {
    const reply = { questions: [question("src/a.ts"), question("src/b.ts")], servedBy: "gemini", model: "m" };
    const parsed = parseQuizResponse(reply, ["./src/a.ts"]);
    expect(parsed?.questions.map((q) => q.source?.path)).toEqual(["src/a.ts"]);
    expect(parsed?.servedBy).toBe("gemini");
    expect(parsed?.model).toBe("m");
  });

  it("returns null for an unknown servedBy, no valid question or a wrong shape", () => {
    expect(parseQuizResponse({ questions: [question("src/a.ts")], servedBy: "evil" }, ["src/a.ts"])).toBeNull();
    expect(parseQuizResponse({ questions: [question("src/x.ts")], servedBy: "gemini" }, ["src/a.ts"])).toBeNull();
    expect(parseQuizResponse({ questions: [{ nonsense: true }], servedBy: "gemini" }, ["src/a.ts"])).toBeNull();
    expect(parseQuizResponse({ questions: [], servedBy: "structural" }, ["src/a.ts"])).toBeNull();
    expect(parseQuizResponse(null, [])).toBeNull();
    expect(parseQuizResponse("text", [])).toBeNull();
  });

  it("leaves out model when the reply has none", () => {
    const parsed = parseQuizResponse({ questions: [question("src/a.ts")], servedBy: "structural" }, ["src/a.ts"]);
    expect(parsed && "model" in parsed).toBe(false);
  });
});

describe("parseGradeResponse", () => {
  it("accepts a good grade and rejects a bad one", () => {
    const ok = { score: 0.5, feedback: "fine", rough: true, servedBy: "keyword" };
    expect(parseGradeResponse(ok)).toEqual(ok);
    expect(parseGradeResponse({ ...ok, score: 2 })).toBeNull();
    expect(parseGradeResponse(undefined)).toBeNull();
  });
});

describe("saved progress", () => {
  it("accepts hosted as the source of the last result", () => {
    const progress = { attempts: 0, lastResult: { at: "2026-11-30T10:00:00.000Z", score: 0.8, understood: true, source: "hosted" } };
    expect(QuizProgressSchema.safeParse(progress).success).toBe(true);
  });
});

describe("P7: fitQuizFiles properties", () => {
  const arbFiles = fc.array(
    fc.record({ path: fc.string({ minLength: 1, maxLength: 10 }), content: fc.string({ unit: "binary", maxLength: 30_000 }) }),
    { maxLength: 10 },
  );

  it("keeps a prefix under the cap and drops a file only when it would not fit", () => {
    fc.assert(
      fc.property(arbFiles, fc.integer({ min: 100, max: 200_000 }), fc.integer({ min: 0, max: 99 }), (files, maxBytes, seed) => {
        const extra = { seed, attempt: 1 };
        const fit = fitQuizFiles(files, extra, maxBytes);
        expect(files.slice(0, fit.files.length)).toEqual(fit.files);
        expect(fit.dropped).toBe(files.length - fit.files.length);
        if (fit.files.length > 0) expect(bytes({ files: fit.files, ...extra })).toBeLessThanOrEqual(maxBytes);
        if (fit.dropped > 0) {
          expect(bytes({ files: files.slice(0, fit.files.length + 1), ...extra })).toBeGreaterThan(maxBytes);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("P8: parseQuizResponse properties", () => {
  it("never throws and never returns an empty list", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (json) => {
        const parsed = parseQuizResponse(json, ["src/a.ts"]);
        if (parsed !== null) expect(parsed.questions.length).toBeGreaterThan(0);
      }),
      { numRuns: 300 },
    );
  });

  it("returns only valid questions about sent paths", () => {
    const arbQuestion = fc.oneof(
      fc.tuple(fc.constantFrom("src/a.ts", "src/b.ts", "other.ts"), fc.nat(5)).map(([path, n]) => question(path, String(n))),
      fc.jsonValue(),
    );
    fc.assert(
      fc.property(fc.array(arbQuestion, { maxLength: 10 }), fc.constantFrom("gemini", "nvidia", "openrouter", "structural", "bad"), (questions, servedBy) => {
        const parsed = parseQuizResponse({ questions, servedBy }, ["src/a.ts", "./src/b.ts"]);
        if (parsed === null) return;
        for (const q of parsed.questions) expect(["src/a.ts", "src/b.ts"]).toContain(q.source?.path);
        expect(servedBy).not.toBe("bad");
      }),
      { numRuns: 200 },
    );
  });
});

describe("P9: parseApiUrl properties", () => {
  it("never throws and only returns safe origins", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 60 }), fc.webUrl(), fc.constant(undefined)), (text) => {
        const url = parseApiUrl(text);
        if (url === undefined) return;
        expect(url.username).toBe("");
        expect(url.password).toBe("");
        expect(url.pathname).toBe("/");
        expect(url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
describe("decision field in the client helpers (Task 13)", () => {
  const decision = "## 2026-12-01 Task 1: t\n" + "- Why: " + "w".repeat(4_000) + "\n";
  it("fitQuizFiles counts a 4 KB decision in the body size, so fewer files fit", () => {
    const files = [0, 1, 2].map((i) => ({ path: `a${i}.ts`, content: "a".repeat(33_000) }));
    const without = fitQuizFiles(files, { seed: 0, attempt: 0 });
    const withDecision = fitQuizFiles(files, { seed: 0, attempt: 0, decision });
    expect(without.files).toHaveLength(3);
    expect(withDecision.files.length).toBeLessThan(without.files.length);
    expect(bytes({ files: withDecision.files, seed: 0, attempt: 0, decision })).toBeLessThanOrEqual(102_400);
  });
  it("fitQuizFiles without a decision gives the same result as before", () => {
    const files = [{ path: "a.ts", content: "a".repeat(50) }];
    expect(fitQuizFiles(files, { seed: 3, attempt: 1 })).toEqual(fitQuizFiles(files, { seed: 3, attempt: 1, decision: undefined }));
  });
  it("parseQuizResponse keeps a question about DECISIONS.md only when that path is allowed", () => {
    const reply = { questions: [question("src/a.ts"), question("DECISIONS.md", "decision")], servedBy: "gemini" };
    expect(parseQuizResponse(reply, ["src/a.ts"])?.questions).toHaveLength(1);
    expect(parseQuizResponse(reply, ["src/a.ts", "DECISIONS.md"])?.questions).toHaveLength(2);
  });
});
