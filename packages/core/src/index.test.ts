import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AUTO_END, AUTO_START, MAP_LIMITS, buildStructureMap, generateStructuralQuestions, hasAutoSection } from "./index.js";
import * as publicApi from "./index.js";

describe("hasAutoSection", () => {
  it("finds a section when start comes before end", () => {
    expect(hasAutoSection(`intro\n${AUTO_START}\nauto\n${AUTO_END}\noutro`)).toBe(true);
  });

  it("rejects text with the markers in the wrong order", () => {
    expect(hasAutoSection(`${AUTO_END}\n${AUTO_START}`)).toBe(false);
  });

  // Smoke test that fast-check is wired up; real properties start in Task 2.
  it("is true for any text wrapped in the markers", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (before, inside, after) => {
        expect(hasAutoSection(before + AUTO_START + inside + AUTO_END + after)).toBe(true);
      }),
    );
  });
});

describe("public exports of seance init", () => {
  it("exposes the config, guard, template and plan functions", () => {
    expect(Object.keys(publicApi)).toEqual(
      expect.arrayContaining([
        "SeanceConfigSchema",
        "firstIssuePath",
        "classifyShellCommand",
        "guardMessage",
        "DEPENDENCY_GUARD_SCRIPT",
        "renderInitFiles",
        "planInit",
        "MANIFEST_PATH",
        "decideFileWrite",
        "evaluateChecklist",
        "detectProject",
      ]),
    );
  });

  it("renders and plans a first run through the public entry point", () => {
    const answers = { projectName: { value: "demo", source: "user" as const } };
    const units = publicApi.renderInitFiles(answers, { targets: ["kiro", "agents-md"], gateMode: "strict", version: "0.0.0-test" });
    const plan = publicApi.planInit(units, new Map(), { schemaVersion: 1, records: {} });
    expect(plan.writes.at(-1)?.path).toBe(publicApi.MANIFEST_PATH);
    expect(plan.writes.every((write) => write.action === "create")).toBe(true);
  });
});

describe("public exports", () => {
  it("exposes the structure map and question generator", () => {
    expect(MAP_LIMITS.maxFiles).toBe(50);
    const map = buildStructureMap([{ path: "a.ts", content: "export function f(a) {}" }]);
    expect(map.files).toHaveLength(1);
    expect(generateStructuralQuestions(map).map((q) => q.id)).toEqual(["param-count:f"]);
  });
});
