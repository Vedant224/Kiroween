// Tests for the stored last-result and consent schemas: the accepted shape and the strict rejections.
import { describe, expect, it } from "vitest";
import { ConsentSchema, LastResultSchema, STORED_LIMITS } from "./stored-schemas.js";

const RESULT = {
  at: "2026-11-30T10:00:00.000Z",
  score: 0.6,
  understood: false,
  servedBy: "gemini",
  model: "gemini-test",
  local: false,
  questions: 5,
  missed: 2,
  source: "demo",
};

describe("LastResultSchema", () => {
  it("accepts a full result and one without a model", () => {
    expect(LastResultSchema.safeParse(RESULT).success).toBe(true);
    const { model: _model, ...withoutModel } = RESULT;
    const parsed = LastResultSchema.safeParse(withoutModel);
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty("model");
  });

  it("rejects values out of range, unknown keys and bad dates", () => {
    const bad: Record<string, unknown>[] = [
      { ...RESULT, score: 1.01 },
      { ...RESULT, score: -0.1 },
      { ...RESULT, score: Number.NaN },
      { ...RESULT, servedBy: "keyword" },
      { ...RESULT, model: "" },
      { ...RESULT, model: "m".repeat(201) },
      { ...RESULT, questions: 0 },
      { ...RESULT, questions: 11 },
      { ...RESULT, questions: 2.5 },
      { ...RESULT, missed: -1 },
      { ...RESULT, missed: 11 },
      { ...RESULT, source: "cli" },
      { ...RESULT, extra: 1 },
      { ...RESULT, at: "yesterday" },
      { ...RESULT, at: "2026-11-30T10:00:00+01:00" },
      { ...RESULT, at: "2026-13-45T10:00:00Z" },
    ];
    for (const value of bad) expect(LastResultSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });
});

describe("ConsentSchema", () => {
  const CONSENT = { pastedCode: "dont-ask", at: "2026-11-30T10:00:00.000Z" };

  it("accepts the exact shape only", () => {
    expect(ConsentSchema.safeParse(CONSENT).success).toBe(true);
    expect(ConsentSchema.safeParse({ ...CONSENT, pastedCode: "always" }).success).toBe(false);
    expect(ConsentSchema.safeParse({ ...CONSENT, x: 1 }).success).toBe(false);
    expect(ConsentSchema.safeParse({ ...CONSENT, at: "now" }).success).toBe(false);
    expect(ConsentSchema.safeParse({ pastedCode: "dont-ask" }).success).toBe(false);
  });
});

describe("STORED_LIMITS", () => {
  it("holds the byte caps the web app checks on the raw text", () => {
    expect(STORED_LIMITS).toEqual({ maxLastResultBytes: 2_048, maxConsentBytes: 1_024 });
  });
});
