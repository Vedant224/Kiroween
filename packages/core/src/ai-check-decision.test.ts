// Tests for the decision question in checkAiQuiz (Task 13, req 3.8 and 3.9): example E-DQ1 and properties DQ1 and DQ2.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { checkAiQuiz, keyTerms } from "./ai-check.js";
import type { QuizItem } from "./ai-schemas.js";
import type { DecisionEntry } from "./decision-log.js";
import { fixtureMap, validQuestions, validQuizJson } from "./test-support/ai-fixtures.js";

const opts = { seed: 0, attempt: 0 };
const ENTRY: DecisionEntry = {
  date: "2026-12-01",
  task: "5",
  title: "Manifest",
  line: 7,
  fields: { built: "a manifest", options: "git history; a hash manifest", chose: "hash manifest", why: "edited files must never be overwritten" },
};

/** The decision question of E-DQ1; `patch` changes fields. */
function decisionQuestion(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "mcq",
    concept: "decision",
    prompt: "Why was the hash manifest chosen?",
    choices: ["Edited files are never overwritten", "It is faster", "Git needs it"],
    answer: "Edited files are never overwritten",
    refs: ["manifest"],
    source: { path: "DECISIONS.md" },
    ...patch,
  };
}
/** Two code mcq, the decision question first, then what-if and explain: 5 questions. */
function reply(decision: unknown): unknown {
  const q = validQuestions();
  return validQuizJson([decision, q[1], q[2], q[3], q[4]]);
}
function decisionItems(items: QuizItem[]): QuizItem[] {
  return items.filter((item) => item.concept === "decision");
}
function run(json: unknown, decision: DecisionEntry | null = ENTRY): QuizItem[] {
  const result = checkAiQuiz(json, fixtureMap, { ...opts, ...(decision === null ? {} : { decision }) });
  return result.ok ? result.value : [];
}

describe("E-DQ1: the decision question", () => {
  it("keeps a grounded question: an mcq with the supported answer, source DECISIONS.md and the entry's heading line", () => {
    const items = run(reply(decisionQuestion()));
    expect(items).toHaveLength(5);
    const [item] = decisionItems(items);
    expect(item).toMatchObject({ id: "ai:mcq:0", kind: "mcq", concept: "decision", origin: "ai", source: { path: "DECISIONS.md", line: 7 } });
    if (item?.kind !== "mcq") throw new Error("expected an mcq");
    expect(item.choices[item.answerIndex]).toBe("Edited files are never overwritten");
  });
  it("has a reserved slot: with 3 code mcq listed before it, it is kept and the third code mcq is dropped", () => {
    const q = validQuestions();
    const items = run(validQuizJson([q[0], q[1], q[2], decisionQuestion(), q[3], q[4]]));
    expect(decisionItems(items)).toHaveLength(1);
    expect(items.filter((item) => item.kind === "mcq")).toHaveLength(3);
    expect(items.filter((item) => item.concept !== "decision" && item.kind === "mcq")).toHaveLength(2);
    expect(items).toHaveLength(5);
  });
  it("drops it when a distractor is also supported by Chose and Why", () => {
    const items = run(reply(decisionQuestion({ choices: ["Edited files are never overwritten", "It is faster", "Files are overwritten when edited"] })));
    expect(decisionItems(items)).toHaveLength(0);
  });
  it("drops it when the correct choice is not supported", () => {
    expect(decisionItems(run(reply(decisionQuestion({ answer: "It is faster" })))) ).toHaveLength(0);
  });
  it("drops it with a map path as source, or as a what-if, or without a decision in the call", () => {
    expect(decisionItems(run(reply(decisionQuestion({ source: { path: "src/math.ts" } }))))).toHaveLength(0);
    expect(decisionItems(run(reply(decisionQuestion({ kind: "what-if" }))))).toHaveLength(0);
    expect(decisionItems(run(reply(decisionQuestion()), null))).toHaveLength(0);
  });
  it("drops it when a ref is not a word of the entry, or no ref is in the prompt", () => {
    expect(decisionItems(run(reply(decisionQuestion({ refs: ["invented"] }))))).toHaveLength(0);
    expect(decisionItems(run(reply(decisionQuestion({ refs: ["overwritten"] }))))).toHaveLength(0); // in the entry, not in the prompt
    expect(decisionItems(run(reply(decisionQuestion({ refs: ["manifest", "invented"] }))))).toHaveLength(0);
  });
  it("matches refs as whole words, ignoring case", () => {
    expect(decisionItems(run(reply(decisionQuestion({ refs: ["Manifest"], prompt: "Why was the hash MANIFEST chosen?" }))))).toHaveLength(1);
    expect(decisionItems(run(reply(decisionQuestion({ refs: ["manifes"] }))))).toHaveLength(0);
  });
  it("checks backticked names: a map name or text from the entry passes, an invented one does not", () => {
    expect(decisionItems(run(reply(decisionQuestion({ prompt: "Why was the `hash manifest` chosen?" }))))).toHaveLength(1);
    expect(decisionItems(run(reply(decisionQuestion({ prompt: "Why did `add` and the manifest matter?" }))))).toHaveLength(1);
    expect(decisionItems(run(reply(decisionQuestion({ prompt: "Why was the manifest `deleteEverything` chosen?" }))))).toHaveLength(0);
    expect(decisionItems(run(reply(decisionQuestion({ choices: ["Edited files are never overwritten", "Because of `evilName`", "Git needs it"] }))))).toHaveLength(0);
  });
  it("keeps only the first of two decision questions", () => {
    const q = validQuestions();
    const second = decisionQuestion({ prompt: "Which manifest was chosen and why?", refs: ["manifest"] });
    const items = run(validQuizJson([decisionQuestion(), second, q[1], q[2], q[3], q[4]]));
    expect(decisionItems(items)).toHaveLength(1);
    expect(decisionItems(items)[0]?.prompt).toBe("Why was the hash manifest chosen?");
  });
  it("a reply whose only valid questions are 2 code ones plus a dropped decision question is `semantic`", () => {
    const q = validQuestions();
    const result = checkAiQuiz(validQuizJson([decisionQuestion({ answer: "It is faster" }), q[0], q[3]]), fixtureMap, { ...opts, decision: ENTRY });
    expect(result).toEqual({ ok: false, reason: "semantic" });
  });
  it("shuffles the choices like any other question", () => {
    const orders = new Set<string>();
    for (let seed = 0; seed < 8; seed += 1) {
      const result = checkAiQuiz(reply(decisionQuestion()), fixtureMap, { seed, attempt: 0, decision: ENTRY });
      if (result.ok) orders.add(decisionItems(result.value)[0]?.kind === "mcq" ? JSON.stringify((decisionItems(result.value)[0] as { choices: string[] }).choices) : "");
    }
    expect(orders.size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

const arbDecision: fc.Arbitrary<DecisionEntry> = fc
  .tuple(
    fc.stringMatching(/^[a-z]{4,10}( [a-z]{4,10}){0,2}$/),
    fc.stringMatching(/^[a-z]{4,10}( [a-z]{4,10}){1,4}$/),
    fc.integer({ min: 1, max: 400 }),
  )
  .map(([chose, why, line]) => ({ date: "2026-01-01", task: "1", title: "t", line, fields: { chose, why } }));

/** 0-2 decision questions built from an entry: supported or unsupported answer, distractors with and without Why words, refs real or not. */
function arbDecisionQuestions(decision: DecisionEntry): fc.Arbitrary<Record<string, unknown>[]> {
  const chose = decision.fields.chose ?? "";
  const why = decision.fields.why ?? "";
  const firstWord = chose.split(" ")[0] ?? "x";
  const question = fc
    .record({
      answer: fc.constantFrom(why, `${why} too`, "It is faster", "Nobody asked for it"),
      distractors: fc.subarray(["It is faster", "Git needs it", "Nobody asked for it", why.split(" ").slice(0, 2).join(" "), `other ${firstWord}`], { minLength: 1, maxLength: 3 }),
      ref: fc.constantFrom(firstWord, "invented"),
      path: fc.constantFrom("DECISIONS.md", "src/math.ts"),
      kind: fc.constantFrom("mcq", "mcq", "what-if"),
    })
    .map(({ answer, distractors, ref, path, kind }) => {
      const choices = [answer, ...distractors.filter((d) => d !== answer)];
      return { kind, concept: "decision", prompt: `Why was ${firstWord} chosen?`, choices, answer, refs: [ref], source: { path } };
    });
  return fc.array(question, { maxLength: 2 });
}

const arbReplyWithDecision: fc.Arbitrary<{ decision: DecisionEntry; questions: unknown[] }> = arbDecision.chain((decision) =>
  fc
    .tuple(arbDecisionQuestions(decision), fc.boolean())
    .map(([decisionQs, first]) => ({ decision, questions: first ? [...decisionQs, ...validQuestions()] : [...validQuestions(), ...decisionQs] })),
);

describe("DQ1: without a decision there is no decision question", () => {
  it("no returned item has concept decision, whatever the reply holds", () => {
    fc.assert(
      fc.property(arbReplyWithDecision, fc.nat(100), ({ questions }, seed) => {
        const result = checkAiQuiz({ questions: questions.slice(0, 8) }, fixtureMap, { seed, attempt: 0 });
        if (result.ok) expect(decisionItems(result.value)).toEqual([]);
      }),
    );
  });
  it("a reply without a decision question gives the same result with and without a decision", () => {
    fc.assert(
      fc.property(arbDecision, fc.nat(100), (decision, seed) => {
        const json = validQuizJson();
        expect(checkAiQuiz(json, fixtureMap, { seed, attempt: 0, decision })).toEqual(checkAiQuiz(json, fixtureMap, { seed, attempt: 0 }));
      }),
    );
  });
});

describe("DQ2: with a decision", () => {
  it("keeps at most one decision question; it is an mcq about DECISIONS.md with one supported choice, and at most 3 mcq are kept", () => {
    fc.assert(
      fc.property(arbReplyWithDecision, fc.nat(100), ({ decision, questions }, seed) => {
        const result = checkAiQuiz({ questions: questions.slice(0, 8) }, fixtureMap, { seed, attempt: 0, decision });
        if (!result.ok) return;
        const kept = decisionItems(result.value);
        expect(kept.length).toBeLessThanOrEqual(1);
        expect(result.value.filter((item) => item.kind === "mcq").length).toBeLessThanOrEqual(3);
        for (const item of kept) {
          expect(item.kind).toBe("mcq");
          expect(item.source).toEqual({ path: "DECISIONS.md", line: decision.line });
          if (item.kind !== "mcq") continue;
          const basis = keyTerms(`${decision.fields.chose} ${decision.fields.why}`);
          const supported = (choice: string) => {
            const terms = keyTerms(choice);
            return terms.size >= 1 && 2 * [...terms].filter((term) => basis.has(term)).length >= terms.size;
          };
          item.choices.forEach((choice, index) => expect(supported(choice)).toBe(index === item.answerIndex));
        }
      }),
    );
  });
});
