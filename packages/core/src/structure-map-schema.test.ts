// Tests for structure-map-schema.ts: the fixture map passes, caps reject, and every map we build passes (property P1).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildStructureMap, type StructureMap } from "./structure-map.js";
import { MAP_SCHEMA_LIMITS, StructureMapSchema } from "./structure-map-schema.js";
import { fixtureFiles, fixtureMap } from "./test-support/ai-fixtures.js";
import { arbProject, toSourceFiles } from "./test-support/arb-project.js";
import { arbProjectWithEdges } from "./test-support/edge-corpus.js";

function withFile(change: (file: StructureMap["files"][number]) => void): StructureMap {
  const map = structuredClone(fixtureMap);
  change(map.files[0]!);
  return map;
}

describe("StructureMapSchema examples", () => {
  it("accepts the fixture project map", () => {
    expect(StructureMapSchema.safeParse(fixtureMap).success).toBe(true);
  });

  it("accepts an empty map", () => {
    expect(StructureMapSchema.safeParse({ schemaVersion: 1, files: [] }).success).toBe(true);
  });

  it("rejects 51 files", () => {
    const files = Array.from({ length: 51 }, (_, i) => ({ path: `f${i}.ts`, content: "export const a = 1;" }));
    // buildStructureMap would throw for 51 files, so the map is made from one file and repeated.
    const one = buildStructureMap([files[0]!]).files[0]!;
    const map = { schemaVersion: 1, files: Array.from({ length: 51 }, () => one) };
    expect(StructureMapSchema.safeParse(map).success).toBe(false);
  });

  it("rejects 2 001 functions in one file", () => {
    const source = Array.from({ length: 2_001 }, (_, i) => `function f${i}(){}`).join("\n");
    const map = buildStructureMap([{ path: "big.ts", content: source }]);
    expect(map.files[0]!.functions).toHaveLength(2_001);
    expect(StructureMapSchema.safeParse(map).success).toBe(false);
  });

  it("accepts exactly 2 000 functions", () => {
    const source = Array.from({ length: MAP_SCHEMA_LIMITS.maxListEntries }, (_, i) => `function f${i}(){}`).join("\n");
    expect(StructureMapSchema.safeParse(buildStructureMap([{ path: "big.ts", content: source }])).success).toBe(true);
  });

  it("rejects a 501-character name", () => {
    const map = withFile((file) => {
      file.functions[0]!.name = "a".repeat(501);
    });
    expect(StructureMapSchema.safeParse(map).success).toBe(false);
  });

  it("accepts a 500-character name", () => {
    const map = withFile((file) => {
      file.functions[0]!.name = "a".repeat(500);
    });
    expect(StructureMapSchema.safeParse(map).success).toBe(true);
  });

  it("rejects schemaVersion 2", () => {
    expect(StructureMapSchema.safeParse({ ...fixtureMap, schemaVersion: 2 }).success).toBe(false);
  });

  it("rejects a missing field and a wrong type", () => {
    expect(StructureMapSchema.safeParse({ schemaVersion: 1 }).success).toBe(false);
    const map = withFile((file) => {
      (file as unknown as { parsed: unknown }).parsed = "yes";
    });
    expect(StructureMapSchema.safeParse(map).success).toBe(false);
  });

  it("rejects a parse message over 1 000 characters", () => {
    const map = withFile((file) => {
      file.errors = [{ message: "x".repeat(1_001), line: 1 }];
    });
    expect(StructureMapSchema.safeParse(map).success).toBe(false);
  });

  it("type test: a parsed map is a StructureMap", () => {
    const parsed = StructureMapSchema.parse(fixtureMap);
    const map: StructureMap = parsed;
    expect(map.files.length).toBe(fixtureFiles.length);
  });
});

describe("StructureMapSchema properties", () => {
  it("P1: every map built from generated projects passes the schema", () => {
    fc.assert(
      fc.property(arbProject, (project) => {
        const result = StructureMapSchema.safeParse(buildStructureMap(toSourceFiles(project)));
        expect(result.success).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("P1: maps from projects with odd syntax pass the schema", () => {
    fc.assert(
      fc.property(arbProjectWithEdges, (files) => {
        expect(StructureMapSchema.safeParse(buildStructureMap(files)).success).toBe(true);
      }),
      { numRuns: 60 },
    );
  });

  it("P1: maps from random token soup pass the schema", () => {
    const token = fc.constantFrom("function", "async", "class", "extends", "import", "export", "default", "from", "{", "}", "(", ")", ";", "=", "=>", "a", "b", "c", "'./x'", "await", "this", ".", ",", "*", "require", "module", "exports", "static", "get", "set", "[", "]", "\n");
    const content = fc.array(token, { maxLength: 200 }).map((tokens) => tokens.join(" "));
    fc.assert(
      fc.property(content, fc.constantFrom("a.ts", "a.js", "a.tsx", "a.jsx"), (code, path) => {
        expect(StructureMapSchema.safeParse(buildStructureMap([{ path, content: code }])).success).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
