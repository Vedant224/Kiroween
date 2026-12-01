// Tests for handlers.ts (H1-H11): real Request objects, fake AI client, fake clock. No network, no netlify-cli, no process.env.
import { describe, expect, it } from "vitest";
import {
  ApiErrorSchema,
  GradeResponseSchema,
  QuizItemSchema,
  StructureMapSchema,
  buildStructureMap,
  createRateLimiter,
  generateStructuralQuestions,
} from "@seance/core";
import { handleGrade, handleQuiz, handleStructure } from "./handlers.js";
import { FILES, GEMINI_ENV, SECRET_BASE_URL, SECRET_KEY, makeDeps, post, validQuizReply } from "./test-support/fake-client.js";

const IP = "203.0.113.7";
const ctx = { ip: IP };
const explainItem = {
  id: "ai:explain:0",
  kind: "explain",
  concept: "data-flow",
  prompt: "Explain what `add` does.",
  origin: "ai",
  source: { path: "src/math.ts", line: 1 },
  rubric: { keyPoints: ["adds the two numbers", "returns the sum"], modelAnswer: "It adds." },
};

async function json(response: Response): Promise<any> {
  return JSON.parse(await response.text());
}

describe("H1: method", () => {
  it("answers 405 with Allow: POST and does not touch the limiter", async () => {
    let checks = 0;
    const limiter = { check: () => (checks++, { allowed: true, remaining: 1, retryAfterSec: 0 }), size: () => 0 };
    const { deps } = makeDeps({ limiter });
    const response = await handleQuiz(new Request("https://seance.test/api/quiz"), ctx, deps);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(ApiErrorSchema.safeParse(await json(response)).success).toBe(true);
    expect(checks).toBe(0);
    const options = await handleQuiz(new Request("https://seance.test/api/quiz", { method: "OPTIONS" }), ctx, deps);
    expect(options.status).toBe(405);
  });
});

describe("H2: content type", () => {
  it("rejects text/plain with 415 and accepts a charset parameter in any case", async () => {
    const { deps } = makeDeps();
    const bad = await handleQuiz(post("/api/quiz", { files: FILES }, { "content-type": "text/plain" }), ctx, deps);
    expect(bad.status).toBe(415);
    expect((await json(bad)).error.code).toBe("unsupported_media_type");
    const none = await handleQuiz(post("/api/quiz", { files: FILES }, {}), ctx, deps);
    expect(none.status).toBe(415);
    const good = await handleQuiz(post("/api/quiz", { files: FILES }, { "content-type": "application/json; charset=UTF-8" }), ctx, deps);
    expect(good.status).toBe(200);
  });
});

describe("H3: body size", () => {
  it("answers 413 for a streamed body of 102 401 bytes without Content-Length", async () => {
    const { deps } = makeDeps();
    const chunk = new Uint8Array(1_024).fill(0x20);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 102_401) return controller.close();
        const size = Math.min(1_024, 102_401 - sent);
        sent += size;
        controller.enqueue(chunk.subarray(0, size));
      },
    });
    const request = new Request("https://seance.test/api/quiz", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit);
    const response = await handleQuiz(request, ctx, deps);
    expect(response.status).toBe(413);
    expect((await json(response)).error.code).toBe("payload_too_large");
  });

  it("answers 413 for a big Content-Length without reading the body", async () => {
    const { deps } = makeDeps();
    let pulls = 0;
    // highWaterMark 0: the stream is only pulled when somebody reads it.
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("https://seance.test/api/quiz", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "200000" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const response = await handleQuiz(request, ctx, deps);
    expect(response.status).toBe(413);
    expect(pulls).toBe(0);
  });

  it("does not answer 413 for exactly 102 400 bytes of padded JSON", async () => {
    const { deps } = makeDeps();
    const text = JSON.stringify({ files: FILES });
    const padded = text + " ".repeat(102_400 - text.length);
    expect(new TextEncoder().encode(padded).length).toBe(102_400);
    const response = await handleQuiz(post("/api/quiz", padded), ctx, deps);
    expect(response.status).toBe(200);
  });
});

describe("H4: bad JSON", () => {
  it("answers 400 invalid_json for a broken, non-UTF-8 or empty body", async () => {
    const { deps } = makeDeps();
    for (const body of ["{", new Uint8Array([0xff, 0xfe]), ""]) {
      const response = await handleQuiz(post("/api/quiz", body), ctx, deps);
      expect(response.status).toBe(400);
      expect((await json(response)).error.code).toBe("invalid_json");
    }
  });
});

describe("H5: invalid body", () => {
  const messageOf = async (body: unknown) => {
    const { deps } = makeDeps();
    const response = await handleQuiz(post("/api/quiz", body), ctx, deps);
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).not.toContain("expected");
    expect(text).not.toContain("export function add");
    return JSON.parse(text).error.message as string;
  };

  it("names the path of the first problem", async () => {
    expect(await messageOf({ files: [] })).toBe("The request body is not valid at files.");
    expect(await messageOf({ files: FILES, extra: 1 })).toBe("The request body is not valid at (root).");
    expect(
      await messageOf({
        files: [
          { path: "a.ts", content: "export function add(){}" },
          { path: "./a.ts", content: "export function add(){}" },
        ],
      }),
    ).toBe("The request body is not valid at files.1.path.");
  });
});

describe("H6: rate limit", () => {
  it("counts by context.ip only, and answers 429 with Retry-After", async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 600_000 });
    const { deps } = makeDeps({ limiter });
    const send = (ip: string, headers: Record<string, string> = {}) =>
      handleQuiz(post("/api/quiz", { files: FILES }, { "content-type": "application/json", ...headers }), { ip }, deps);
    expect((await send(IP)).status).toBe(200);
    expect((await send(IP)).status).toBe(200);
    const third = await send(IP);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("600");
    expect((await json(third)).error.code).toBe("rate_limited");
    expect((await send("198.51.100.1")).status).not.toBe(429);
    expect((await send(IP, { "x-forwarded-for": "198.51.100.1", "x-nf-client-connection-ip": "198.51.100.2" })).status).toBe(429);
  });

  it("puts clients without an IP in one shared bucket", async () => {
    const { deps } = makeDeps({ limit: 1 });
    const send = () => handleQuiz(post("/api/quiz", { files: FILES }), {}, deps);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });

  it("counts a bad request too", async () => {
    const { deps } = makeDeps({ limit: 1 });
    expect((await handleQuiz(post("/api/quiz", "{"), ctx, deps)).status).toBe(400);
    expect((await handleQuiz(post("/api/quiz", "{"), ctx, deps)).status).toBe(429);
  });
});

describe("H7: quiz without providers", () => {
  it("answers the structural questions and calls no provider", async () => {
    const { deps, calls } = makeDeps({ env: {} });
    const response = await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps);
    expect(response.status).toBe(200);
    const body = await json(response);
    const expected = generateStructuralQuestions(buildStructureMap(FILES), { count: 5, seed: 0, attempt: 0 })
      .map((q) => ({ ...q, origin: "structural" }))
      .filter((q) => QuizItemSchema.safeParse(q).success);
    expect(expected.length).toBeGreaterThan(0);
    expect(body.servedBy).toBe("structural");
    expect(body.questions).toEqual(expected);
    expect("model" in body).toBe(false);
    expect("attempts" in body).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("uses seed and attempt from the body", async () => {
    const { deps } = makeDeps();
    const a = await json(await handleQuiz(post("/api/quiz", { files: FILES, seed: 3, attempt: 1 }), ctx, deps));
    const expected = generateStructuralQuestions(buildStructureMap(FILES), { count: 5, seed: 3, attempt: 1 }).map((q) => ({ ...q, origin: "structural" }));
    expect(a.questions).toEqual(expected.filter((q) => QuizItemSchema.safeParse(q).success));
  });
});

describe("H8: quiz with a provider", () => {
  it("falls back to the structural questions when the provider times out", async () => {
    const { deps, calls } = makeDeps({ env: GEMINI_ENV, behavior: { kind: "timeout" } });
    const body = await json(await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps));
    expect(calls.length).toBeGreaterThan(0);
    expect(body.servedBy).toBe("structural");
    expect(body.questions.length).toBeGreaterThan(0);
  });

  it("answers with servedBy gemini and the model for a valid AI reply", async () => {
    const { deps } = makeDeps({ env: GEMINI_ENV, behavior: { kind: "reply", content: validQuizReply() } });
    const response = await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.servedBy).toBe("gemini");
    expect(body.model).toBe("gemini-test");
    expect(body.questions.every((q: unknown) => QuizItemSchema.safeParse(q).success)).toBe(true);
    expect(body.questions.some((q: { origin: string }) => q.origin === "ai")).toBe(true);
  });
});

describe("H9: grade", () => {
  const send = (body: unknown, options: Parameters<typeof makeDeps>[0] = {}) => handleGrade(post("/api/grade", body), ctx, makeDeps(options).deps);

  it("rejects a non-explain item and a too long answer", async () => {
    const mcq = { ...explainItem, kind: "mcq", rubric: undefined, choices: ["a", "b"], answerIndex: 0 };
    const first = await send({ item: mcq, answer: "x" });
    expect(first.status).toBe(400);
    expect((await json(first)).error.message).toBe("The request body is not valid at item.kind.");
    const second = await send({ item: explainItem, answer: "a".repeat(2_001) });
    expect((await json(second)).error.message).toBe("The request body is not valid at answer.");
  });

  it("gives a rough keyword grade when the provider fails", async () => {
    const response = await send({ item: explainItem, answer: "it adds the two numbers and returns the sum" }, { env: GEMINI_ENV, behavior: { kind: "timeout" } });
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(GradeResponseSchema.safeParse(body).success).toBe(true);
    expect(body.servedBy).toBe("keyword");
    expect(body.rough).toBe(true);
  });

  it("uses the provider grade when it answers", async () => {
    const reply = JSON.stringify({ covered: [0, 1], feedback: "Good." });
    const response = await send({ item: explainItem, answer: "it adds the two numbers and returns the sum" }, { env: GEMINI_ENV, behavior: { kind: "reply", content: reply } });
    const body = await json(response);
    expect(body.servedBy).toBe("gemini");
    expect(body.rough).toBe(false);
    expect(body.score).toBeGreaterThan(0);
  });
});

describe("H13: hosted time limits (changed after review)", () => {
  // The fake factory records the limit the chain gives each call. If a handler used `readChainConfig` (CLI limits) instead of
  // `hostedChainConfig`, a provider timeout of 60 000 would reach the client unchanged.
  const callQuiz = (deps: Parameters<typeof handleQuiz>[2]) => handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps);
  const callGrade = (deps: Parameters<typeof handleGrade>[2]) => handleGrade(post("/api/grade", { item: explainItem, answer: "it adds" }), ctx, deps);
  const calls = [
    ["quiz", callQuiz],
    ["grade", callGrade],
  ] as const;

  it.each(calls)("%s: a high AI_PROVIDER_TIMEOUT_MS and AI_CHAIN_TIMEOUT_MS give at most 15 000 per call", async (_name, call) => {
    const env = { ...GEMINI_ENV, GEMINI_MODEL: "m1,m2", AI_PROVIDER_TIMEOUT_MS: "60000", AI_CHAIN_TIMEOUT_MS: "120000" };
    const { deps, timeouts } = makeDeps({ env, behavior: { kind: "timeout" } });
    expect((await call(deps)).status).toBe(200);
    expect(timeouts).toEqual([15_000, 15_000]);
  });

  it.each(calls)("%s: without env limits a call gets 10 000", async (_name, call) => {
    const { deps, timeouts } = makeDeps({ env: GEMINI_ENV, behavior: { kind: "timeout" } });
    await call(deps);
    expect(timeouts).toEqual([10_000]);
  });

  it.each(calls)("%s: env can lower the limits (a chain limit below the provider limit wins)", async (_name, call) => {
    const { deps, timeouts } = makeDeps({ env: { ...GEMINI_ENV, AI_CHAIN_TIMEOUT_MS: "5000" }, behavior: { kind: "timeout" } });
    await call(deps);
    expect(timeouts).toEqual([5_000]);
  });
});

describe("H10: structure", () => {
  it("answers the map", async () => {
    const { deps, calls } = makeDeps({ env: GEMINI_ENV });
    const response = await handleStructure(post("/api/structure", { files: FILES }), ctx, deps);
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(StructureMapSchema.safeParse(body.map).success).toBe(true);
    expect(body.map).toEqual(buildStructureMap(FILES));
    expect(calls).toHaveLength(0);
  });

  it("answers 422 map_too_large for a map over the caps", async () => {
    const content = Array.from({ length: 2_001 }, (_, i) => `function f${i}(){}`).join("\n");
    const { deps } = makeDeps();
    const response = await handleStructure(post("/api/structure", { files: [{ path: "big.ts", content }] }), ctx, deps);
    expect(response.status).toBe(422);
    expect((await json(response)).error.code).toBe("map_too_large");
  });
});

describe("H11: headers and logs", () => {
  it("sends the safe headers and no CORS header on every response, and logs one clean line per request", async () => {
    const { deps, logs } = makeDeps({ env: GEMINI_ENV, behavior: { kind: "timeout" }, limit: 4 });
    const secretCode = "export const SUPER_SECRET_CODE_MARKER = 1;";
    const secretAnswer = "MY-PRIVATE-ANSWER-TEXT";
    const responses = [
      await handleQuiz(post("/api/quiz", { files: [{ path: "private/name.ts", content: secretCode }] }), ctx, deps),
      await handleQuiz(new Request("https://seance.test/api/quiz"), ctx, deps),
      await handleQuiz(post("/api/quiz", "{"), ctx, deps),
      await handleGrade(post("/api/grade", { item: explainItem, answer: secretAnswer }), ctx, makeDeps({ env: GEMINI_ENV, behavior: { kind: "timeout" } }).deps),
      await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps),
      await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps), // 4th counted POST
      await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps), // 429
    ];
    expect(responses.map((r) => r.status)).toContain(429);
    for (const response of responses) {
      expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
    // The grade call used its own deps; its log is checked in the next test. Here: one line for each of the 6 other requests.
    expect(logs).toHaveLength(6);
    for (const line of logs) {
      for (const secret of [secretCode, "SUPER_SECRET_CODE_MARKER", "private/name.ts", secretAnswer, SECRET_KEY, SECRET_BASE_URL, "secret-gateway", IP]) {
        expect(line).not.toContain(secret);
      }
      const parsed = JSON.parse(line);
      expect(Object.keys(parsed).every((key) => ["route", "status", "ms", "servedBy", "error"].includes(key))).toBe(true);
    }
    expect(JSON.parse(logs[0]!)).toEqual({ route: "quiz", status: 200, ms: 0, servedBy: "structural" });
  });

  it("logs one line for a grade call without the answer", async () => {
    const { deps, logs } = makeDeps({ env: GEMINI_ENV, behavior: { kind: "timeout" } });
    await handleGrade(post("/api/grade", { item: explainItem, answer: "MY-PRIVATE-ANSWER-TEXT" }), ctx, deps);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toEqual({ route: "grade", status: 200, ms: 0, servedBy: "keyword" });
  });

  it("answers 500 internal for an unexpected error and logs only the error name", async () => {
    const limiter = {
      check: () => {
        throw new TypeError(`broken with ${SECRET_KEY}`);
      },
      size: () => 0,
    };
    const { deps, logs } = makeDeps({ limiter });
    const response = await handleQuiz(post("/api/quiz", { files: FILES }), ctx, deps);
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text).error.code).toBe("internal");
    expect(text).not.toContain(SECRET_KEY);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toEqual({ route: "quiz", status: 500, ms: 0, error: "TypeError" });
  });
});
// Task 13: the optional `decision` text of /api/quiz (hosted-api requirement 5.5). Numbered H13-H16 in the spec; the earlier
// "H13: hosted time limits" test keeps its label, so these are named by their spec number and the word decision.
describe("H13-H16 decision field (Task 13)", () => {
  const DECISION = "## 2026-12-01 Task 1: Manifest\n- Built: a manifest\n- Chose: hash manifest\n- Why: edited files must never be overwritten\n";
  const reply = { kind: "reply", content: validQuizReply() } as const;
  it("H13 decision: a valid decision reaches the model as the Latest decision part", async () => {
    const { deps, requests } = makeDeps({ env: GEMINI_ENV, behavior: reply });
    const response = await handleQuiz(post("/api/quiz", { files: FILES, decision: DECISION }), ctx, deps);
    expect(response.status).toBe(200);
    expect(requests).toHaveLength(1);
    const user = requests[0]?.messages[1]?.content ?? "";
    expect(user).toContain("## Latest decision (DECISIONS.md)");
    expect(user).toContain("- Chose: hash manifest");
    expect(requests[0]?.messages[0]?.content).toContain("Decision question");
  });
  it("H14 decision: 4 097 characters is a 400 invalid_body at decision, and 4 096 is accepted", async () => {
    const { deps } = makeDeps({ env: GEMINI_ENV, behavior: reply });
    const response = await handleQuiz(post("/api/quiz", { files: FILES, decision: "x".repeat(4_097) }), ctx, deps);
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error.code).toBe("invalid_body");
    expect(body.error.message).toBe("The request body is not valid at decision.");
    expect((await handleQuiz(post("/api/quiz", { files: FILES, decision: "x".repeat(4_096) }), ctx, deps)).status).toBe(200);
  });
  it("H15 decision: text without a usable entry is ignored silently (200, no decision part)", async () => {
    for (const decision of ["no entry here", "## 2026-12-01 Task 1: t\n- Built: only this\n", "## 2026-12-01 Task 1: t\n- Chose: x\n- Why: none\n"]) {
      const { deps, requests } = makeDeps({ env: GEMINI_ENV, behavior: reply });
      const response = await handleQuiz(post("/api/quiz", { files: FILES, decision }), ctx, deps);
      expect(response.status).toBe(200);
      expect(requests[0]?.messages[1]?.content).not.toContain("Latest decision");
      expect(requests[0]?.messages[0]?.content).not.toContain("Decision question");
    }
  });
  it("H16 decision: the log line has no decision text, and a request without decision is unchanged", async () => {
    const { deps, logs } = makeDeps({ env: GEMINI_ENV, behavior: reply });
    await handleQuiz(post("/api/quiz", { files: FILES, decision: DECISION }), ctx, deps);
    expect(logs).toHaveLength(1);
    for (const secret of ["hash manifest", "overwritten", "Manifest", "DECISIONS"]) expect(logs[0]).not.toContain(secret);
    const plain = makeDeps({ env: GEMINI_ENV, behavior: reply });
    await handleQuiz(post("/api/quiz", { files: FILES }), ctx, plain.deps);
    expect(plain.requests[0]?.messages[1]?.content).not.toContain("Latest decision");
  });
  it("uses only the latest entry of the text", async () => {
    const two = `## 2026-11-01 Task 0: Old\n- Chose: old choice\n- Why: old reason\n${DECISION}`;
    const { deps, requests } = makeDeps({ env: GEMINI_ENV, behavior: reply });
    await handleQuiz(post("/api/quiz", { files: FILES, decision: two }), ctx, deps);
    const user = requests[0]?.messages[1]?.content ?? "";
    expect(user).toContain("hash manifest");
    expect(user).not.toContain("old choice");
  });
});
