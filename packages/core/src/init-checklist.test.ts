// Tests for the init checklist: completeness (E1, P1), text cleaning (E2, P2) and the answers schema.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CHECKLIST,
  CHECKLIST_IDS,
  InitAnswersSchema,
  cleanAnswerText,
  evaluateChecklist,
  type Answer,
  type ChecklistId,
  type InitAnswers,
} from "./init-checklist.js";
import { arbAnswers } from "./test-support/arb-answers.js";

const REQUIRED: ChecklistId[] = ["projectName", "description", "audience", "language", "framework", "packageManager", "testRunner", "experience"];
const OPTIONAL: ChecklistId[] = ["outOfScope", "conventions"];

const user = (value: string): Answer => ({ value, source: "user" });

/** Answers where each listed id has an answer from the user. */
function answered(...ids: ChecklistId[]): InitAnswers {
  return Object.fromEntries(ids.map((id) => [id, user("x")]));
}

describe("CHECKLIST table", () => {
  it("lists the ten ids in the documented order, 8 required then 2 optional", () => {
    expect(CHECKLIST.map((item) => item.id)).toEqual([...CHECKLIST_IDS]);
    expect(CHECKLIST.filter((item) => item.required).map((item) => item.id)).toEqual(REQUIRED);
    expect(CHECKLIST.filter((item) => !item.required).map((item) => item.id)).toEqual(OPTIONAL);
  });

  it("gives every choice item its choices and every suggestion a valid value and a reason", () => {
    for (const item of CHECKLIST) {
      if (item.kind === "choice") expect(item.choices?.length, item.id).toBeGreaterThan(0);
      for (const suggestion of item.suggestions ?? []) {
        expect(suggestion.reason.length, `${item.id}: ${suggestion.value}`).toBeGreaterThan(0);
        const answers = { [item.id]: { value: suggestion.value, source: "suggested" } };
        expect(InitAnswersSchema.safeParse(answers).success, `${item.id}: ${suggestion.value}`).toBe(true);
      }
    }
  });

  it("keeps every default valid for its item", () => {
    for (const item of CHECKLIST) {
      if (item.default === undefined) continue;
      expect(InitAnswersSchema.safeParse({ [item.id]: { value: item.default, source: "default" } }).success, item.id).toBe(true);
    }
  });
});

describe("evaluateChecklist (E1)", () => {
  it("is 90 and complete when the 8 required items are answered and no optional one", () => {
    expect(evaluateChecklist(answered(...REQUIRED))).toEqual({ percent: 90, complete: true, missingRequired: [], undecided: [] });
  });

  it("is 88 and incomplete with 7 required (no audience) and both optional", () => {
    const result = evaluateChecklist(answered(...REQUIRED.filter((id) => id !== "audience"), ...OPTIONAL));
    expect(result).toEqual({ percent: 88, complete: false, missingRequired: ["audience"], undecided: ["audience"] });
  });

  it("is 100 when all 10 are answered", () => {
    expect(evaluateChecklist(answered(...CHECKLIST_IDS))).toMatchObject({ percent: 100, complete: true });
  });

  it("is 0 for no answers, with all 8 required missing in table order", () => {
    expect(evaluateChecklist({})).toEqual({ percent: 0, complete: false, missingRequired: REQUIRED, undecided: REQUIRED });
  });

  it("is 95 with the 8 required and one optional item", () => {
    expect(evaluateChecklist(answered(...REQUIRED, "outOfScope")).percent).toBe(95);
  });

  it("does not count an item whose source is undecided", () => {
    const answers: InitAnswers = { ...answered(...REQUIRED), framework: { value: "", source: "undecided" } };
    expect(evaluateChecklist(answers)).toMatchObject({ percent: 78, complete: false, missingRequired: ["framework"] });
  });

  it("matches the --yes example: 4 of 8 required answered is 45 percent", () => {
    const answers: InitAnswers = {
      projectName: { value: "demo", source: "detected" },
      language: { value: "JavaScript", source: "detected" },
      packageManager: { value: "npm", source: "detected" },
      experience: { value: "beginner", source: "default" },
    };
    const result = evaluateChecklist(answers);
    expect(result.percent).toBe(45);
    expect(result.undecided).toEqual(["description", "audience", "framework", "testRunner"]);
  });
});

describe("P1: completeness", () => {
  it("is an integer 0..100 and complete exactly when percent >= 90 and nothing required is missing", () => {
    fc.assert(
      fc.property(arbAnswers, (answers) => {
        const { percent, complete, missingRequired } = evaluateChecklist(answers);
        expect(Number.isInteger(percent)).toBe(true);
        expect(percent).toBeGreaterThanOrEqual(0);
        expect(percent).toBeLessThanOrEqual(100);
        expect(complete).toBe(percent >= 90);
        expect(complete).toBe(missingRequired.length === 0);
      }),
    );
  });

  it("never goes down when one more item is answered", () => {
    fc.assert(
      fc.property(arbAnswers, fc.constantFrom(...CHECKLIST_IDS), (answers, id) => {
        const before = evaluateChecklist(answers).percent;
        const after = evaluateChecklist({ ...answers, [id]: user("something") }).percent;
        expect(after).toBeGreaterThanOrEqual(before);
      }),
    );
  });
});

describe("cleanAnswerText (E2)", () => {
  it("turns line breaks into spaces, removes comment markers and trims", () => {
    expect(cleanAnswerText("  My\napp <!-- x -->  ", 80)).toBe("My app x");
  });

  it("removes markers that the removal itself creates", () => {
    expect(cleanAnswerText("<!<!---->--", 80)).toBe("");
    expect(cleanAnswerText("--<!-->-", 80)).toBe("-"); // "<!--" goes, which makes "-->", which goes
  });

  it("cuts a 300-character description to 200", () => {
    expect(cleanAnswerText("a".repeat(300), 200)).toBe("a".repeat(200));
  });

  it("cuts by characters, not UTF-16 units, so an emoji is never split", () => {
    expect(cleanAnswerText("😀".repeat(5), 3)).toBe("😀😀😀");
  });

  it("trims the end again after cutting", () => {
    expect(cleanAnswerText("ab cd", 3)).toBe("ab");
  });

  it("replaces tabs, DEL, C1 controls and U+2028 with a space", () => {
    expect(cleanAnswerText("a\tb\u007fc\u0085d\u2028e", 80)).toBe("a b c d e");
  });
});

describe("P2: cleanAnswerText output", () => {
  // Plain strings rarely contain markers, so mix the dangerous pieces in on purpose.
  const piece = fc.constantFrom("<!--", "-->", "<!", "--", ">", "\n", "\r", "\t", " ", "\u0000", "\u2028", "😀", "a", "b");
  const arbText = fc.oneof(fc.string(), fc.array(piece, { maxLength: 30 }).map((parts) => parts.join("")));

  it("has no control character, no comment marker, is short enough, trimmed, and cleaning again changes nothing", () => {
    fc.assert(
      fc.property(arbText, fc.integer({ min: 0, max: 40 }), (text, maxLength) => {
        const out = cleanAnswerText(text, maxLength);
        expect(out).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
        expect(out).not.toContain("<!--");
        expect(out).not.toContain("-->");
        expect(Array.from(out).length).toBeLessThanOrEqual(maxLength);
        expect(out).toBe(out.trim());
        expect(cleanAnswerText(out, maxLength)).toBe(out);
      }),
    );
  });
});

describe("InitAnswersSchema", () => {
  const parse = (answers: unknown) => InitAnswersSchema.safeParse(answers);

  it("accepts an empty object and a normal answer set", () => {
    expect(parse({}).success).toBe(true);
    expect(
      parse({
        projectName: user("todo"),
        language: { value: "TypeScript", source: "detected" },
        testRunner: { value: "", source: "undecided" },
      }).success,
    ).toBe(true);
  });

  it("rejects a control character and a line break", () => {
    expect(parse({ description: user("line one\nline two") }).success).toBe(false);
    expect(parse({ description: user("bell\u0007") }).success).toBe(false);
  });

  it("rejects comment markers", () => {
    expect(parse({ description: user("a <!-- b") }).success).toBe(false);
    expect(parse({ conventions: user("a --> b") }).success).toBe(false);
  });

  it("rejects an over-long text and accepts one at the limit", () => {
    expect(parse({ description: user("a".repeat(201)) }).success).toBe(false);
    expect(parse({ description: user("a".repeat(200)) }).success).toBe(true);
    expect(parse({ projectName: user("a".repeat(81)) }).success).toBe(false);
  });

  it("counts characters, not UTF-16 units, for the length", () => {
    expect(parse({ projectName: user("😀".repeat(80)) }).success).toBe(true);
  });

  it("rejects an unknown choice value", () => {
    expect(parse({ language: user("Rust") }).success).toBe(false);
    expect(parse({ experience: user("expert") }).success).toBe(false);
    expect(parse({ packageManager: user("npm ") }).success).toBe(false);
  });

  it("accepts any framework text up to 60 characters and rejects 61", () => {
    expect(parse({ framework: user("SolidStart + tRPC") }).success).toBe(true);
    expect(parse({ framework: user("f".repeat(60)) }).success).toBe(true);
    expect(parse({ framework: user("f".repeat(61)) }).success).toBe(false);
  });

  it("rejects an empty answered value, a value on an undecided answer and an unknown source", () => {
    expect(parse({ description: user("") }).success).toBe(false);
    expect(parse({ description: { value: "text", source: "undecided" } }).success).toBe(false);
    expect(parse({ description: { value: "text", source: "guess" } }).success).toBe(false);
  });

  it("reports the item in the issue path", () => {
    const result = parse({ language: user("Rust") });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(["language", "value"]);
  });

  it("accepts every answer set the generator makes", () => {
    fc.assert(
      fc.property(arbAnswers, (answers) => {
        expect(parse(answers).success).toBe(true);
      }),
    );
  });
});
