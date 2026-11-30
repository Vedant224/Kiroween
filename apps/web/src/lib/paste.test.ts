// Tests for the paste check: example X4 and property W3.
import fc from "fast-check";
import { API_LIMITS, QuizRequestSchema } from "@seance/core";
import { describe, expect, it } from "vitest";
import { checkPaste } from "./paste.js";

describe("checkPaste (X4)", () => {
  it("accepts a small file", () => {
    const result = checkPaste("snippet.ts", "export const a = 1;\n");
    expect(result).toEqual({ ok: true, file: { path: "snippet.ts", content: "export const a = 1;\n" }, kb: 1 });
  });

  it("trims the name but keeps the content as it is", () => {
    const result = checkPaste("  src/app.TSX ", "  x  ");
    expect(result).toEqual({ ok: true, file: { path: "src/app.TSX", content: "  x  " }, kb: 1 });
  });

  it("rejects the wrong extension, a bad name and blank code", () => {
    expect(checkPaste("notes.txt", "x")).toMatchObject({ ok: false, error: "extension" });
    expect(checkPaste("../a.ts", "x")).toMatchObject({ ok: false, error: "name" });
    expect(checkPaste("/abs.ts", "x")).toMatchObject({ ok: false, error: "name" });
    expect(checkPaste("", "x")).toMatchObject({ ok: false, error: "name" });
    expect(checkPaste("a b.ts", "x")).toMatchObject({ ok: false, error: "name" });
    expect(checkPaste("a.ts", "  \n")).toEqual({ ok: false, error: "empty", message: "Paste some code first." });
  });

  it("measures the whole request", () => {
    expect(checkPaste("snippet.ts", "a".repeat(102_400))).toEqual({
      ok: false,
      error: "too-large",
      message: "Your code is 101 KB with the request around it; the limit is 100 KB.",
    });
    expect(checkPaste("snippet.ts", "a".repeat(102_300))).toMatchObject({ ok: true, kb: 100 });
  });
});

describe("checkPaste properties", () => {
  it("W3: never throws; ok results fit the request schema and the body cap; too-large matches the worst-case body size", () => {
    const arbName = fc.oneof(
      fc.constantFrom("snippet.ts", "src/app.tsx", "a.js", "b.MJS", "notes.txt", "../x.ts", "", " ", "a b.ts"),
      fc.string({ maxLength: 20 }),
    );
    const arbContent = fc.oneof(
      fc.string({ maxLength: 200 }),
      fc.integer({ min: 102_000, max: 103_000 }).map((n) => "a".repeat(n)),
      fc.integer({ min: 34_000, max: 34_500 }).map((n) => "é€".repeat(n)),
    );
    fc.assert(
      fc.property(arbName, arbContent, (name, content) => {
        const result = checkPaste(name, content);
        const worstBytes = new TextEncoder().encode(
          JSON.stringify({ files: [{ path: name.trim(), content }], seed: API_LIMITS.maxSeed, attempt: API_LIMITS.maxAttempt }),
        ).length;
        if (result.ok) {
          const body = { files: [result.file], seed: API_LIMITS.maxSeed, attempt: API_LIMITS.maxAttempt };
          expect(QuizRequestSchema.safeParse(body).success).toBe(true);
          expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(API_LIMITS.maxBodyBytes);
        } else if (result.error === "too-large") {
          expect(worstBytes).toBeGreaterThan(API_LIMITS.maxBodyBytes);
        }
        const nameOk = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/.test(name.trim()) && /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/i.test(name.trim()) && name.trim().length <= 100;
        if (nameOk && content.trim() !== "") {
          expect(result.ok === false && result.error === "too-large").toBe(worstBytes > API_LIMITS.maxBodyBytes);
        }
      }),
    );
  });
});
