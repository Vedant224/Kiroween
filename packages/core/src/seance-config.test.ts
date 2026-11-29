// Tests for SeanceConfigSchema: a valid config round-trips (unknown keys kept), bad configs are rejected with a usable path.
import { describe, expect, it } from "vitest";
import { SeanceConfigSchema, firstIssuePath } from "./seance-config.js";

const goodConfig = {
  schemaVersion: 1,
  answers: {
    projectName: { value: "todo", source: "detected" },
    audience: { value: "", source: "undecided" },
  },
  targets: ["kiro", "agents-md"],
  gate: { mode: "strict", passMark: 0.7 },
  dependencyGuard: { allow: ["zod", "@scope/pkg"] },
  createdWith: "0.0.0-test",
};

describe("SeanceConfigSchema", () => {
  it("round-trips a valid config and keeps unknown keys at every level", () => {
    const config = { ...goodConfig, myNote: { a: 1 }, gate: { ...goodConfig.gate, custom: true }, dependencyGuard: { allow: ["zod"], why: "x" } };
    expect(SeanceConfigSchema.parse(config)).toEqual(config);
  });

  it("fills passMark with 0.7 and an empty allow list when they are missing", () => {
    const parsed = SeanceConfigSchema.parse({ ...goodConfig, gate: { mode: "soft" }, dependencyGuard: undefined });
    expect(parsed.gate).toEqual({ mode: "soft", passMark: 0.7 });
    expect(parsed.dependencyGuard).toEqual({ allow: [] });
  });

  it("keeps a hand-edited passMark", () => {
    expect(SeanceConfigSchema.parse({ ...goodConfig, gate: { mode: "strict", passMark: 0.9 } }).gate.passMark).toBe(0.9);
  });

  it("rejects another schema version", () => {
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, schemaVersion: 2 }).success).toBe(false);
  });

  it("rejects an unknown target and an empty target list", () => {
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, targets: ["kiro", "vscode"] }).success).toBe(false);
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, targets: [] }).success).toBe(false);
  });

  it("rejects gate mode maybe and a pass mark outside 0..1", () => {
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, gate: { mode: "maybe", passMark: 0.7 } }).success).toBe(false);
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, gate: { mode: "soft", passMark: 1.5 } }).success).toBe(false);
  });

  it("rejects an allow list that is not an array", () => {
    expect(SeanceConfigSchema.safeParse({ ...goodConfig, dependencyGuard: { allow: "zod" } }).success).toBe(false);
  });

  it("accepts 200 allow entries and rejects 201, an empty name and a name over 214 characters", () => {
    const withAllow = (allow: string[]) => SeanceConfigSchema.safeParse({ ...goodConfig, dependencyGuard: { allow } }).success;
    const names = (n: number) => Array.from({ length: n }, (_, i) => `pkg-${i}`);
    expect(withAllow(names(200))).toBe(true);
    expect(withAllow(names(201))).toBe(false);
    expect(withAllow([""])).toBe(false);
    expect(withAllow(["x".repeat(214)])).toBe(true);
    expect(withAllow(["x".repeat(215)])).toBe(false);
  });

  it("rejects answers that fail the answers schema", () => {
    const bad = { ...goodConfig, answers: { language: { value: "Cobol", source: "user" } } };
    expect(SeanceConfigSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects values that are not objects", () => {
    for (const value of [null, [], "text", 7]) expect(SeanceConfigSchema.safeParse(value).success).toBe(false);
  });
});

describe("firstIssuePath", () => {
  it("names the first problem as a dotted path", () => {
    const result = SeanceConfigSchema.safeParse({ ...goodConfig, gate: { mode: "maybe", passMark: 0.7 } });
    expect(result.success).toBe(false);
    if (!result.success) expect(firstIssuePath(result.error)).toBe("gate.mode");
  });

  it("names array positions and answer fields", () => {
    const list = SeanceConfigSchema.safeParse({ ...goodConfig, dependencyGuard: { allow: ["ok", 5] } });
    if (!list.success) expect(firstIssuePath(list.error)).toBe("dependencyGuard.allow.1");
    const answer = SeanceConfigSchema.safeParse({ ...goodConfig, answers: { language: { value: "Cobol", source: "user" } } });
    if (!answer.success) expect(firstIssuePath(answer.error)).toBe("answers.language.value");
  });

  it("says (root) when the whole value is wrong", () => {
    const result = SeanceConfigSchema.safeParse(null);
    if (!result.success) expect(firstIssuePath(result.error)).toBe("(root)");
  });
});
