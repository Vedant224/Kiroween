// Tests for mcp-tools.ts: input schemas (M7), fitList (M5), capJsonText (M6), toolText (M10) and the fixed errors.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { AI_LIMITS } from "./ai-schemas.js";
import {
  EmptyInputSchema,
  GetDecisionsInputSchema,
  MCP_ERRORS,
  MCP_INPUT_SCHEMAS,
  MCP_LIMITS,
  MCP_TOOL_NAMES,
  SubmitAnswerInputSchema,
  capJsonText,
  fitList,
  mcpError,
  toolText,
} from "./mcp-tools.js";

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const validSubmit = { quizId: "mq_0123456789abcdef", questionId: "q1" };

describe("input schemas (examples)", () => {
  it("accepts {} for the three no-input tools", () => {
    for (const name of ["get_project_context", "get_due_reviews", "start_quiz"] as const) {
      expect(MCP_INPUT_SCHEMAS[name].safeParse({}).success).toBe(true);
    }
  });
  it("rejects an extra key", () => {
    expect(EmptyInputSchema.safeParse({ extra: 1 }).success).toBe(false);
    expect(GetDecisionsInputSchema.safeParse({ count: 2, extra: 1 }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, extra: 1 }).success).toBe(false);
  });
  it("checks the count of get_decisions", () => {
    expect(GetDecisionsInputSchema.safeParse({}).success).toBe(true);
    expect(GetDecisionsInputSchema.safeParse({ count: 10 }).success).toBe(true);
    expect(GetDecisionsInputSchema.safeParse({ count: 0 }).success).toBe(false);
    expect(GetDecisionsInputSchema.safeParse({ count: 11 }).success).toBe(false);
    expect(GetDecisionsInputSchema.safeParse({ count: 1.5 }).success).toBe(false);
  });
  it("checks the submit_answer fields", () => {
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceNumber: 1 }).success).toBe(true);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceText: "delta" }).success).toBe(true);
    // Changed Dec 2 after manual test: the 0-based `choiceIndex` is gone, and 0 is not a choice number.
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceIndex: 0 }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceNumber: 0 }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceText: "" }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceNumber: "1" }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, text: "an answer" }).success).toBe(true);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, questionId: "x".repeat(201) }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, questionId: "" }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, quizId: "mq_XYZ" }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, quizId: "mq_0123456789ABCDEF" }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceNumber: 11 }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, choiceNumber: -1 }).success).toBe(false);
    expect(SubmitAnswerInputSchema.safeParse({ ...validSubmit, text: "x".repeat(AI_LIMITS.maxAnswerChars + 1) }).success).toBe(false);
  });
  it("names exactly five tools, each with a schema", () => {
    expect([...MCP_TOOL_NAMES]).toEqual(["get_project_context", "get_due_reviews", "get_decisions", "start_quiz", "submit_answer"]);
    expect(Object.keys(MCP_INPUT_SCHEMAS).sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });
});

describe("M7: submit_answer schema", () => {
  const hex16 = fc.stringMatching(/^[0-9a-f]{16}$/);
  const withinCaps = fc.record(
    {
      quizId: hex16.map((hex) => `mq_${hex}`),
      questionId: fc.string({ minLength: 1, maxLength: MCP_LIMITS.maxQuestionIdChars }),
      choiceNumber: fc.integer({ min: 1, max: MCP_LIMITS.maxChoiceNumber }),
      text: fc.string({ maxLength: AI_LIMITS.maxAnswerChars }),
    },
    { requiredKeys: ["quizId", "questionId"] },
  );
  it("passes any input within caps", () => {
    fc.assert(fc.property(withinCaps, (input) => SubmitAnswerInputSchema.safeParse(input).success));
  });
  it("fails an unknown key, an oversize string, an index out of range and a wrong type", () => {
    fc.assert(
      fc.property(
        withinCaps,
        fc.stringMatching(/^[a-z]{3,8}$/).filter((key) => !["quizId", "questionId", "choiceNumber", "choiceText", "text"].includes(key)),
        fc.oneof(
          fc.constant<(input: object) => object>((input) => ({ ...input, questionId: "x".repeat(MCP_LIMITS.maxQuestionIdChars + 1) })),
          fc.constant<(input: object) => object>((input) => ({ ...input, text: "x".repeat(AI_LIMITS.maxAnswerChars + 1) })),
          fc.constant<(input: object) => object>((input) => ({ ...input, choiceNumber: MCP_LIMITS.maxChoiceNumber + 1 })),
          fc.constant<(input: object) => object>((input) => ({ ...input, choiceNumber: "1" })),
          fc.constant<(input: object) => object>((input) => ({ ...input, quizId: 7 })),
        ),
        (input, key, damage) => {
          expect(SubmitAnswerInputSchema.safeParse({ ...input, [key]: 1 }).success).toBe(false);
          expect(SubmitAnswerInputSchema.safeParse(damage(input)).success).toBe(false);
        },
      ),
    );
  });
  it("get_decisions: only integers 1..10 pass", () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: -50, max: 50 }), fc.double({ noNaN: true })), (count) => {
        const ok = Number.isInteger(count) && count >= 1 && count <= 10;
        expect(GetDecisionsInputSchema.safeParse({ count }).success).toBe(ok);
      }),
    );
  });
});

describe("M5: fitList", () => {
  const build = (items: string[], truncated: boolean): unknown => ({ items, truncated });
  it("keeps everything when it fits", () => {
    expect(JSON.parse(fitList(build, ["a", "b"], 1_000))).toEqual({ items: ["a", "b"], truncated: false });
  });
  it("cuts to the longest prefix that fits", () => {
    const text = fitList(build, ["aaaa", "bbbb", "cccc"], 45);
    const parsed = JSON.parse(text) as { items: string[]; truncated: boolean };
    expect(parsed).toEqual({ items: ["aaaa", "bbbb"], truncated: true });
    expect(bytes(text)).toBeLessThanOrEqual(45);
  });
  it("is at most maxBytes, valid JSON, a prefix, and truncated iff an item was dropped", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 30 }), fc.integer({ min: 40, max: 800 }), (items, maxBytes) => {
        const text = fitList(build, items, maxBytes);
        const parsed = JSON.parse(text) as { items: string[]; truncated: boolean };
        expect(bytes(text)).toBeLessThanOrEqual(maxBytes);
        expect(items.slice(0, parsed.items.length)).toEqual(parsed.items);
        expect(parsed.truncated).toBe(parsed.items.length < items.length);
      }),
    );
  });
});

describe("M6: capJsonText", () => {
  it("cuts a 40 KB string of quotes to fit 32 KB escaped", () => {
    const result = capJsonText('"'.repeat(40_000), MCP_LIMITS.maxProjectBytes);
    expect(result.truncated).toBe(true);
    expect(bytes(JSON.stringify(result.text))).toBeLessThanOrEqual(MCP_LIMITS.maxProjectBytes);
    expect(result.text.length).toBe(16_383);
  });
  it("leaves a short text alone", () => {
    expect(capJsonText("hello", 100)).toEqual({ text: "hello", truncated: false });
  });
  it("never splits a surrogate pair", () => {
    const result = capJsonText("a😀😀", 2 + 1 + 4 + 3);
    expect(result).toEqual({ text: "a😀", truncated: true });
  });
  it("fits the cap, keeps a prefix, ends on a whole character, and is truncated iff shorter", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 300 }), fc.integer({ min: 2, max: 400 }), (input, maxBytes) => {
        const result = capJsonText(input, maxBytes);
        expect(bytes(JSON.stringify(result.text))).toBeLessThanOrEqual(maxBytes);
        expect(input.startsWith(result.text)).toBe(true);
        expect(result.truncated).toBe(result.text.length < input.length);
        if (result.truncated) {
          // the cut text ends on a whole code point: the next code point of the input starts right after it
          const last = result.text.charCodeAt(result.text.length - 1);
          const next = input.charCodeAt(result.text.length);
          expect(last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff).toBe(false);
        }
      }),
    );
  });
});

describe("M10: toolText", () => {
  it("returns compact JSON for a small value", () => {
    expect(toolText({ a: 1 })).toEqual({ ok: true, text: '{"a":1}' });
  });
  it("rejects a value over 64 KB", () => {
    expect(toolText("x".repeat(70_000))).toMatchObject({ ok: false, code: "output-too-large", text: MCP_ERRORS["output-too-large"] });
  });
  it("gives internal for undefined and for a cycle", () => {
    expect(toolText(undefined)).toMatchObject({ ok: false, code: "internal" });
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(toolText(cycle)).toMatchObject({ ok: false, code: "internal" });
  });
  it("is at most 64 KB or output-too-large for any value", () => {
    fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), fc.string({ minLength: 60_000, maxLength: 70_000 })), (value) => {
        const reply = toolText(value);
        if (reply.ok) expect(bytes(reply.text)).toBeLessThanOrEqual(MCP_LIMITS.maxOutputBytes);
        else expect(["output-too-large", "internal"]).toContain(reply.code);
      }),
      { numRuns: 60 },
    );
  });
});

describe("mcpError", () => {
  it("uses the fixed text of the code", () => {
    expect(mcpError("unknown-quiz")).toEqual({ ok: false, code: "unknown-quiz", text: MCP_ERRORS["unknown-quiz"] });
  });
  it("puts a cleaned, capped current id into wrong-question", () => {
    expect(mcpError("wrong-question", "q1")).toEqual({ ok: false, code: "wrong-question", text: "seance: answer question q1 first" });
    const reply = mcpError("wrong-question", `\x1b[31m${"a".repeat(500)}`);
    expect(reply.text.length).toBeLessThan(300);
    expect(reply.text).not.toContain("\x1b");
  });
});
