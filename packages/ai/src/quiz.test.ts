// Tests for generateQuiz: examples E1, E3, E4 (and E7 through the chain), properties P1, P2, P3 and P5.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { buildQuizMessages, buildStructureMap, DECISION_PROMPT_RULES, generateStructuralQuestions, QUIZ_CONCEPTS, QuizItemSchema, scoreQuiz } from "@seance/core";
import type { DecisionEntry } from "@seance/core";
import { generateQuiz } from "./quiz.js";
import { readChainConfig } from "./providers.js";
import {
  arbScripts,
  arbTimeouts,
  envFor,
  expectedAttempts,
  fakeFactory,
  settle,
  timeoutEnv,
} from "./test-support/fake-client.js";
import type { FakeCall, MultiScripts, Script, Scripts } from "./test-support/fake-client.js";
import { fixtureFiles, fixtureMap, QUIZ_CONTENTS, QUIZ_VARIANTS, validQuestions } from "./test-support/fixture.js";

const ok: Script = { kind: "success", delayMs: 0 };
const all = (script: Script): Scripts => ({ gemini: script, openrouter: script, nvidia: script });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function input(extra: { seed?: number; attempt?: number } = {}) {
  return { map: fixtureMap, files: fixtureFiles, ...extra };
}

describe("generateQuiz examples", () => {
  it("E1: Gemini returns a valid 3 + 1 + 1 quiz", async () => {
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS) };
    const { result: quiz } = await settle(generateQuiz(input(), deps));
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.model).toBe("test-model-gemini");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.every((q) => q.origin === "ai")).toBe(true);
    expect(quiz.attempts).toEqual([{ provider: "gemini", model: "test-model-gemini", outcome: "ok", ms: 0 }]);
    expect(quiz.unconfigured).toEqual([]);
    expect(quiz.questions.map((q) => q.kind)).toEqual(["mcq", "mcq", "mcq", "what-if", "explain"]);
  });

  it("E3: three failures give the structural questions, unchanged", async () => {
    const scripts: Scripts = {
      gemini: { kind: "http-429", delayMs: 10 },
      nvidia: { kind: "bad-json", delayMs: 10 },
      openrouter: { kind: "semantic-fail", delayMs: 10 },
    };
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS) };
    const { result: quiz } = await settle(generateQuiz(input(), deps));
    expect(quiz.servedBy).toBe("structural");
    expect("model" in quiz).toBe(false); // no model answered
    expect(quiz.attempts.map((a) => a.outcome)).toEqual(["http", "not-json", "semantic"]);
    const structural = generateStructuralQuestions(fixtureMap, { count: 5 });
    expect(quiz.questions).toEqual(structural.map((q) => ({ ...q, origin: "structural" })));
    expect(quiz.questions.length).toBeGreaterThan(0);
  });

  it("E14: Gemini model A is rate-limited (429), model B on the same key serves the quiz", async () => {
    const scripts = { gemini: [{ kind: "http-429", delayMs: 5 }, ok], nvidia: [ok], openrouter: [ok] } satisfies MultiScripts;
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS) };
    const { result: quiz } = await settle(generateQuiz(input(), deps));
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.model).toBe("gemini-m1");
    expect(quiz.attempts).toEqual([
      { provider: "gemini", model: "gemini-m0", outcome: "http", ms: 5, status: 429 },
      { provider: "gemini", model: "gemini-m1", outcome: "ok", ms: 0 },
    ]);
    expect(quiz.questions.every((q) => q.origin === "ai")).toBe(true);
  });

  it("E4: an empty env gives structural questions, no attempts and all providers unconfigured", async () => {
    const quiz = await generateQuiz(input(), { config: readChainConfig({}) });
    expect(quiz.servedBy).toBe("structural");
    expect(quiz.attempts).toEqual([]);
    expect(quiz.unconfigured).toEqual(["gemini", "nvidia", "openrouter"]);
    expect(quiz.questions.length).toBeGreaterThan(0);
    expect(quiz.questions.length).toBeLessThanOrEqual(5);
  });

  it("E7: a ghost name and a bad answer are dropped, and 3 left questions are topped up with 2 structural ones", async () => {
    const q = validQuestions();
    const ghost = { ...q[0], prompt: "Which file exports `deleteUser`?", refs: ["deleteUser"] };
    const badAnswer = { ...q[1], answer: "not a choice" };
    const reply = JSON.stringify({ questions: [ghost, badAnswer, q[0], q[2], q[4]] });
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, { ...QUIZ_CONTENTS, success: reply }) };
    const { result: quiz } = await settle(generateQuiz(input(), deps));
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.questions.map((x) => x.origin)).toEqual(["ai", "ai", "structural", "structural", "ai"]);
    expect(quiz.questions.at(-1)?.kind).toBe("explain");
    expect(quiz.questions.some((x) => x.prompt.includes("deleteUser"))).toBe(false);
  });

  it("tops the quiz up again when a structural question does not fit the output schema (changed after review)", async () => {
    // `src/b.ts` has a 520-character function name, so 2 of the 5 structural questions are too long for QuizItemSchema.
    const longName = "x".repeat(520);
    const files = [
      { path: "src/a.ts", content: "export function alpha(a){return beta(a);}\nexport function beta(b){return b;}\nexport async function gamma(c,d){return alpha(c);}\nexport class Box { open(x){return x;} }\n" },
      { path: "src/b.ts", content: `import { alpha } from "./a";\nexport function ${longName}(a,b){return alpha(a);}\nexport function delta(a){return ${longName}(a,1);}\n` },
    ];
    const map = buildStructureMap(files);
    const structural = generateStructuralQuestions(map, { count: 5 });
    const fitting = structural.filter((q) => QuizItemSchema.safeParse({ ...q, origin: "structural" }).success);
    expect(structural).toHaveLength(5);
    expect(fitting.length).toBe(3); // the test only means something if the schema drops some

    const mcq = (concept: string, prompt: string, choices: string[], answer: string, refs: string[], path: string) =>
      ({ kind: "mcq", concept, prompt, choices, answer, refs, source: { path } });
    const reply = JSON.stringify({
      questions: [
        mcq("exports", "Which file exports `alpha`?", ["src/a.ts", "src/b.ts"], "src/a.ts", ["alpha"], "src/a.ts"), // choices of a name question must be paths of the map (changed Dec 2 after manual test)
        mcq("async-functions", "Is `gamma` async?", ["Yes", "No"], "Yes", ["gamma"], "src/a.ts"),
        mcq("classes", "Which class has the method `open`?", ["Box", "alpha"], "Box", ["open"], "src/a.ts"),
      ],
    });
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, { ...QUIZ_CONTENTS, success: reply }) };
    const { result: quiz } = await settle(generateQuiz({ map, files }, deps));
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.map((q) => q.origin)).toEqual(["ai", "ai", "ai", "structural", "structural"]);
    expect(quiz.questions.every((q) => QuizItemSchema.safeParse(q).success)).toBe(true);
    expect(new Set(quiz.questions.map((q) => q.id)).size).toBe(5);

    // Without AI, the invalid questions are dropped first and the next valid ones fill the 5 slots (changed Dec 2 after review).
    const offline = await generateQuiz({ map, files }, { config: readChainConfig({}) });
    expect(offline.servedBy).toBe("structural");
    expect(offline.questions).toHaveLength(5);
    expect(offline.questions.every((q) => QuizItemSchema.safeParse(q).success)).toBe(true);
    const firstFiveValid = generateStructuralQuestions(map, { count: 10 })
      .map((q) => ({ ...q, origin: "structural" as const }))
      .filter((q) => QuizItemSchema.safeParse(q).success)
      .slice(0, 5);
    expect(offline.questions).toEqual(firstFiveValid);
  });
  // Changed Dec 2 after review: cutting the list to 5 before the schema filter gave 4 questions when one was too long.
  it("the structural fallback has 5 questions when some of the first 5 are invalid", async () => {
    const valid = (q: ReturnType<typeof generateStructuralQuestions>[number]) => QuizItemSchema.safeParse({ ...q, origin: "structural" }).success;
    const files = [{ path: "src/a.ts", content: "export function alpha(a){return beta(a);}\nexport function beta(b){return b;}\nexport async function gamma(c,d){return alpha(c);}\nexport class Box { open(x){return x;} }\n" }];
    // A 520-character function name in `src/b.ts` makes some of the first 5 structural questions too long for QuizItemSchema.
    const longName = "y".repeat(520);
    const longFiles = [...files, { path: "src/b.ts", content: `import { alpha } from "./a";\nexport function delta(a,b){return alpha(a);}\nexport function ${longName}(a){return delta(a,1);}\nexport function zeta(a){return delta(a,2);}\n` }];
    const longMap = buildStructureMap(longFiles);
    const candidates = generateStructuralQuestions(longMap, { count: 10 }).filter(valid);
    const invalidInFirstFive = generateStructuralQuestions(longMap, { count: 5 }).filter((q) => !valid(q)).length;
    expect(invalidInFirstFive).toBeGreaterThanOrEqual(1); // the test only means something if the first 5 hold an invalid question
    expect(candidates.length).toBeGreaterThanOrEqual(5);
    const offline = await generateQuiz({ map: longMap, files: longFiles }, { config: readChainConfig({}) });
    expect(offline.questions).toHaveLength(5);
    expect(offline.questions.every((q) => QuizItemSchema.safeParse(q).success)).toBe(true);
  });

  it("moves to the next provider when a reply has fewer than 3 valid questions", async () => {
    const reply = JSON.stringify({ questions: [validQuestions()[0]] });
    const scripts = all(ok);
    const clientFactory = fakeFactory(scripts, { ...QUIZ_CONTENTS, success: reply });
    const { result: quiz } = await settle(generateQuiz(input(), { config: readChainConfig(envFor(scripts)), clientFactory }));
    expect(quiz.servedBy).toBe("structural");
    expect(quiz.attempts.map((a) => a.outcome)).toEqual(["semantic", "semantic", "semantic"]);
  });

  it("sends one system and one user message with max_tokens 6000, and only code from the project", async () => {
    const requests: import("./providers.js").ChatRequest[] = [];
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS, { requests }) };
    await settle(generateQuiz({ map: fixtureMap, files: [...fixtureFiles, { path: ".env", content: "TOKEN=hunter2" }] }, deps));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.maxTokens).toBe(6_000);
    expect(requests[0]?.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(JSON.stringify(requests[0])).not.toContain("hunter2");
  });

  it("throws a RangeError for a map that is not schemaVersion 1, before any call", async () => {
    const calls: FakeCall[] = [];
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS, { calls }) };
    const oldMap = { ...fixtureMap, schemaVersion: 2 } as unknown as typeof fixtureMap;
    await expect(generateQuiz({ map: oldMap, files: fixtureFiles }, deps)).rejects.toThrow(RangeError);
    await expect(generateQuiz({ map: fixtureMap, files: fixtureFiles, seed: -1 }, deps)).rejects.toThrow(RangeError);
    expect(calls).toEqual([]);
  });

  it("uses the attempt to reorder choices without changing which questions are asked", async () => {
    const scripts = all(ok);
    const make = async (attempt: number) => {
      const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, QUIZ_CONTENTS) };
      return (await settle(generateQuiz(input({ attempt }), deps))).result.questions;
    };
    const a = await make(0);
    const orders = new Set<string>();
    for (let attempt = 1; attempt < 8; attempt++) {
      const b = await make(attempt);
      expect(b.map((q) => q.id)).toEqual(a.map((q) => q.id));
      orders.add(JSON.stringify(b.map((q) => (q.kind === "explain" ? [] : q.choices))));
    }
    orders.add(JSON.stringify(a.map((q) => (q.kind === "explain" ? [] : q.choices))));
    expect(orders.size).toBeGreaterThan(1);
  });
});

// Scripts for the quiz are valid for the fixture map; the map and files are the same in every run.
describe("generateQuiz properties", () => {
  // The reply of a "successful" provider is drawn from several quiz replies (full, partial, with invalid items, unusable),
  // not always the same valid set (changed after review).
  const arbVariant = fc.constantFrom(...QUIZ_VARIANTS);
  const arbUsableVariant = fc.constantFrom(...QUIZ_VARIANTS.filter((v) => v.usable));

  it("P1: always resolves with questions that pass QuizItemSchema and scoreQuiz", async () => {
    await fc.assert(
      fc.asyncProperty(arbScripts, arbTimeouts, arbVariant, async (scripts, t, variant) => {
        const config = readChainConfig(envFor(scripts, timeoutEnv(t)));
        const { result: quiz } = await settle(generateQuiz(input(), { config, clientFactory: fakeFactory(scripts, variant.contents) }));
        const ids = quiz.questions.map((q) => q.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(quiz.questions.length).toBeLessThanOrEqual(5);
        for (const q of quiz.questions) {
          expect(QuizItemSchema.safeParse(q).success).toBe(true);
          expect((QUIZ_CONCEPTS as readonly string[]).includes(q.concept)).toBe(true);
        }
        expect(() => scoreQuiz(quiz.questions, [])).not.toThrow();
        if (quiz.servedBy === "structural") {
          expect(quiz.questions.length).toBe(generateStructuralQuestions(fixtureMap, { count: 5 }).length);
        } else {
          expect(quiz.questions.length).toBe(5);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("P2 and P3: servedBy is the first provider that succeeds in time; attempts and unconfigured match the scripts", async () => {
    await fc.assert(
      fc.asyncProperty(arbScripts, arbTimeouts, arbUsableVariant, async (scripts, t, variant) => {
        const config = readChainConfig(envFor(scripts, timeoutEnv(t)));
        const { result: quiz } = await settle(generateQuiz(input(), { config, clientFactory: fakeFactory(scripts, variant.contents) }));
        const expected = expectedAttempts(scripts, t);
        expect(quiz.attempts).toEqual(expected);
        expect(quiz.servedBy).toBe(expected.find((a) => a.outcome === "ok")?.provider ?? "structural");
        const missing = (["gemini", "nvidia", "openrouter"] as const).filter((n) => scripts[n].kind === "missing-config");
        expect(quiz.unconfigured).toEqual(missing);
      }),
      { numRuns: 100 },
    );
  });

  it("P5: an API key never appears in the quiz result", async () => {
    const arbKey = fc.string({ unit: "grapheme-ascii", minLength: 20, maxLength: 40 }).filter((s) => s.trim() === s);
    await fc.assert(
      fc.asyncProperty(arbScripts, arbKey, arbKey, arbKey, arbVariant, async (scripts, k1, k2, k3, variant) => {
        const config = readChainConfig(envFor(scripts, {}, { gemini: k1, openrouter: k2, nvidia: k3 }));
        const { result: quiz } = await settle(generateQuiz(input(), { config, clientFactory: fakeFactory(scripts, variant.contents) }));
        const text = JSON.stringify(quiz);
        for (const key of [k1, k2, k3]) expect(text.includes(key)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});

// Task 13: the decision question (ai-chain req 4.5, properties DQ4).
describe("generateQuiz with a decision", () => {
  const decision: DecisionEntry = {
    date: "2026-12-01",
    task: "5",
    title: "Manifest",
    line: 7,
    fields: { built: "a manifest", chose: "hash manifest", why: "edited files must never be overwritten", options: "git history" },
  };
  const decisionQuestion = {
    kind: "mcq",
    concept: "decision",
    prompt: "Why was the hash manifest chosen?",
    choices: ["Edited files are never overwritten", "It is faster", "Git needs it"],
    answer: "Edited files are never overwritten",
    refs: ["manifest"],
    source: { path: "DECISIONS.md" },
  };
  const q = validQuestions();
  const withDecisionReply = JSON.stringify({ questions: [decisionQuestion, q[1], q[2], q[3], q[4]] });
  const decisionContents = { ...QUIZ_CONTENTS, success: withDecisionReply };

  it("sends the decision part to the model and keeps the grounded decision question", async () => {
    const requests: import("./providers.js").ChatRequest[] = [];
    const scripts = all(ok);
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, decisionContents, { requests }) };
    const { result: quiz } = await settle(generateQuiz({ ...input(), decision }, deps));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.messages).toEqual(buildQuizMessages(fixtureMap, fixtureFiles, decision));
    expect(requests[0]?.messages[0]?.content.endsWith(DECISION_PROMPT_RULES)).toBe(true);
    expect(requests[0]?.messages[1]?.content).toContain("## Latest decision (DECISIONS.md)");
    expect(quiz.servedBy).toBe("gemini");
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.filter((item) => item.concept === "decision")).toHaveLength(1);
    expect(quiz.questions.find((item) => item.concept === "decision")?.source).toEqual({ path: "DECISIONS.md", line: 7 });
  });
  it("an entry without Why or Chose sends no decision part and drops a decision question", async () => {
    for (const fields of [{ chose: "hash manifest" }, { why: "because" }, { chose: "none", why: "none" }, {}]) {
      const requests: import("./providers.js").ChatRequest[] = [];
      const scripts = all(ok);
      const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, decisionContents, { requests }) };
      const { result: quiz } = await settle(generateQuiz({ ...input(), decision: { ...decision, fields } }, deps));
      expect(requests[0]?.messages).toEqual(buildQuizMessages(fixtureMap, fixtureFiles));
      expect(JSON.stringify(requests[0])).not.toContain("Latest decision");
      expect(quiz.questions.some((item) => item.concept === "decision")).toBe(false);
    }
  });
  it("a decision question the checks drop is replaced by a structural question, so there are still 5", async () => {
    const bad = { ...decisionQuestion, answer: "It is faster" }; // the correct choice has no support in Chose and Why
    const scripts = all(ok);
    const contents = { ...QUIZ_CONTENTS, success: JSON.stringify({ questions: [bad, ...q] }) };
    const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, contents) };
    const { result: quiz } = await settle(generateQuiz({ ...input(), decision }, deps));
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions.some((item) => item.concept === "decision")).toBe(false);
  });
  it("DQ4: any failure mix still gives a valid quiz, and with every provider failing the questions are the no-decision structural quiz", async () => {
    await fc.assert(
      fc.asyncProperty(arbScripts, arbTimeouts, fc.constantFrom(...QUIZ_VARIANTS.map((v) => v.contents), decisionContents), async (scripts, t, contents) => {
        const config = readChainConfig(envFor(scripts, timeoutEnv(t)));
        const { result: quiz } = await settle(generateQuiz({ ...input(), decision }, { config, clientFactory: fakeFactory(scripts, contents) }));
        const ids = quiz.questions.map((item) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(quiz.questions.length).toBeLessThanOrEqual(5);
        for (const item of quiz.questions) expect(QuizItemSchema.safeParse(item).success).toBe(true);
        expect(() => scoreQuiz(quiz.questions, [])).not.toThrow();
        if (quiz.servedBy === "structural") {
          expect(quiz.questions.some((item) => item.concept === "decision")).toBe(false);
        }
      }),
      { numRuns: 100 },
    );
  });
  it("DQ4: with every provider failing the questions equal the quiz without a decision", async () => {
    const scripts: Scripts = { gemini: { kind: "http-429", delayMs: 1 }, nvidia: { kind: "bad-json", delayMs: 1 }, openrouter: { kind: "semantic-fail", delayMs: 1 } };
    const run = async (extra: { decision?: DecisionEntry }) => {
      const deps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, decisionContents) };
      return (await settle(generateQuiz({ ...input(), ...extra }, deps))).result;
    };
    const withDecision = await run({ decision });
    const without = await run({});
    expect(withDecision.servedBy).toBe("structural");
    expect(withDecision.questions).toEqual(without.questions);
  });
});
