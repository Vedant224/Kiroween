// Tests for the API client with a fake fetch: example X11 (api part) and the happy paths. No network is used.
import { describe, expect, it, vi } from "vitest";
import type { QuizItem } from "@seance/core";
import { postGrade, postQuiz, postStructure } from "./api.js";

const FILES = [{ path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }\n" }];

const MCQ = {
  kind: "mcq",
  id: "q1",
  concept: "exports",
  prompt: "Which file exports `add`?",
  choices: ["src/math.ts", "src/other.ts"],
  answerIndex: 0,
  source: { path: "src/math.ts", line: 1 },
  origin: "ai",
} satisfies QuizItem;

const EXPLAIN = {
  kind: "explain",
  id: "q2",
  concept: "data-flow",
  prompt: "Explain what `add` returns.",
  source: { path: "src/math.ts", line: 1 },
  origin: "ai",
  rubric: { keyPoints: ["adds the two numbers", "returns the sum"] },
} satisfies QuizItem;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

describe("postQuiz", () => {
  it("sends the request as specified and reads a valid reply", async () => {
    const fake = vi.fn(async (_path: string | URL | Request, _init?: RequestInit) => jsonResponse({ questions: [MCQ], servedBy: "gemini", model: "g-1" }));
    const result = await postQuiz(FILES, 3, 1, { fetch: fake as unknown as typeof fetch });
    expect(result).toMatchObject({ ok: true, value: { servedBy: "gemini", model: "g-1" } });
    const [path, init] = fake.mock.calls[0]!;
    expect(path).toBe("/api/quiz");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(init?.body))).toEqual({ files: FILES, seed: 3, attempt: 1 });
    expect(Object.keys(JSON.parse(String(init?.body)))).not.toContain("decision"); // the web app has no DECISIONS.md (Task 13)
  });

  it("X11: does not send a body over 102 400 bytes", async () => {
    const fake = vi.fn();
    const big = [{ path: "src/big.ts", content: "a".repeat(102_400) }];
    const result = await postQuiz(big, 0, 0, { fetch: fake as unknown as typeof fetch });
    expect(result).toEqual({ ok: false, failure: { kind: "invalid-request" } });
    expect(fake).not.toHaveBeenCalled();
  });

  it("X11: times out when fetch never answers", async () => {
    const never = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const result = await postQuiz(FILES, 0, 0, { fetch: never, timeoutMs: { structure: 10, quiz: 10, grade: 10 } });
    expect(result).toEqual({ ok: false, failure: { kind: "timeout" } });
  });

  it("X11: reports a network failure when fetch rejects", async () => {
    const failing = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await postQuiz(FILES, 0, 0, { fetch: failing })).toEqual({ ok: false, failure: { kind: "network" } });
  });

  it("X11: rejects a reply whose question points at a path that was not sent", async () => {
    const elsewhere = { ...MCQ, source: { path: "src/unsent.ts", line: 1 } };
    const fake = (async () => jsonResponse({ questions: [elsewhere], servedBy: "gemini" })) as unknown as typeof fetch;
    expect(await postQuiz(FILES, 0, 0, { fetch: fake })).toEqual({ ok: false, failure: { kind: "invalid-reply" } });
  });

  it("reads a 429 with Retry-After", async () => {
    const fake = (async () => jsonResponse({ error: { code: "rate_limited", message: "slow down" } }, 429, { "Retry-After": "12" })) as unknown as typeof fetch;
    expect(await postQuiz(FILES, 0, 0, { fetch: fake })).toEqual({
      ok: false,
      failure: { kind: "http", status: 429, code: "rate_limited", retryAfterSec: 12 },
    });
  });

  it("treats a reply over the size cap as invalid", async () => {
    const huge = (async () => new Response("a".repeat(262_145), { status: 200 })) as unknown as typeof fetch;
    expect(await postQuiz(FILES, 0, 0, { fetch: huge })).toEqual({ ok: false, failure: { kind: "invalid-reply" } });
  });
});

describe("postStructure and postGrade", () => {
  it("reads a map reply", async () => {
    const map = { schemaVersion: 1, files: [] };
    const fake = vi.fn(async (_path: string | URL | Request, _init?: RequestInit) => jsonResponse({ map }));
    const result = await postStructure(FILES, { fetch: fake as unknown as typeof fetch });
    expect(result).toEqual({ ok: true, value: map });
    expect(fake.mock.calls[0]![0]).toBe("/api/structure");
    expect(JSON.parse(String(fake.mock.calls[0]![1]?.body))).toEqual({ files: FILES });
  });

  it("rejects a map reply of the wrong shape", async () => {
    const fake = (async () => jsonResponse({ map: { files: "nope" } })) as unknown as typeof fetch;
    expect(await postStructure(FILES, { fetch: fake })).toEqual({ ok: false, failure: { kind: "invalid-reply" } });
  });

  it("reads a grade reply and refuses to send a choice question", async () => {
    const reply = { score: 0.5, feedback: "ok", rough: false, servedBy: "nvidia", model: "n-1" };
    const fake = vi.fn(async (_path: string | URL | Request, _init?: RequestInit) => jsonResponse(reply));
    expect(await postGrade(EXPLAIN, "it adds two numbers", { fetch: fake as unknown as typeof fetch })).toEqual({ ok: true, value: reply });
    expect(fake.mock.calls[0]![0]).toBe("/api/grade");
    const other = vi.fn();
    expect(await postGrade(MCQ, "x", { fetch: other as unknown as typeof fetch })).toEqual({ ok: false, failure: { kind: "invalid-request" } });
    expect(other).not.toHaveBeenCalled();
  });
});
