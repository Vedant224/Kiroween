// Tests for change selection: examples E4 and E5, the excluded paths, and properties P8 and P9.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { STATE_LIMITS } from "./seance-state.js";
import {
  MAX_CHANGED_FILES,
  MAX_MAP_FILES,
  buildSnapshot,
  changeFingerprint,
  isExcludedPath,
  mergeChangeLists,
  pickMapFiles,
  selectNewChanges,
  type ChangeKind,
  type ChangedFile,
} from "./sync-changes.js";
const H = (c: string) => `blob:${c.repeat(40)}`;
function file(path: string, snapshot: string, kind: ChangeKind = "modified"): ChangedFile {
  return { path, added: 1, deleted: 0, binary: false, untracked: kind === "new", kind, snapshot };
}
describe("isExcludedPath", () => {
  it("excludes PROJECT.md, .seance and names with CR, LF or U+FFFD", () => {
    for (const path of ["PROJECT.md", ".seance", ".seance/state.json", "a\nb", "a\rb", "a\uFFFDb"]) expect(isExcludedPath(path)).toBe(true);
  });
  it("excludes Seance's generated hook files and any node_modules folder (changed after review)", () => {
    for (const path of [".kiro/seance/dependency-guard.mjs", "node_modules/a/index.js", "packages/x/node_modules/y.js"]) expect(isExcludedPath(path)).toBe(true);
  });
  it("keeps look-alikes", () => {
    for (const path of ["docs/PROJECT.md", ".seancex/a", "src/a.ts", ".kiro/seance", ".kiro/seancex/a.js", ".kiro/hooks/a.js", "my_node_modules/a.js", "src/node_modules.ts"]) expect(isExcludedPath(path)).toBe(false);
  });
  it("excludes a path over 500 characters but not one of exactly 500", () => {
    expect(isExcludedPath("a".repeat(STATE_LIMITS.maxPathChars + 1))).toBe(true);
    expect(isExcludedPath("a".repeat(STATE_LIMITS.maxPathChars))).toBe(false);
  });
});
describe("mergeChangeLists (E4)", () => {
  it("merges, drops excluded paths, keeps the tracked entry and sorts", () => {
    const result = mergeChangeLists(
      [
        { path: "src/a.ts", added: 3, deleted: 1, binary: false },
        { path: "PROJECT.md", added: 9, deleted: 0, binary: false },
      ],
      ["src/a.ts", "new.ts", ".seance/state.json"],
    );
    expect(result).toEqual({
      changes: [
        { path: "new.ts", added: 0, deleted: 0, binary: false, untracked: true },
        { path: "src/a.ts", added: 3, deleted: 1, binary: false, untracked: false },
      ],
      omitted: 0,
    });
  });
  it("drops a path over 500 characters and counts it as omitted, once per distinct path", () => {
    const long = `${"d/".repeat(250)}x.ts`; // 505 characters
    const result = mergeChangeLists([{ path: long, added: 1, deleted: 0, binary: false }], [long, "ok.ts", "PROJECT.md", `${"e".repeat(501)}.ts`]);
    expect(result.changes.map((c) => c.path)).toEqual(["ok.ts"]);
    expect(result.omitted).toBe(2);
  });
  it("keeps 200 paths and counts the rest", () => {
    const paths = Array.from({ length: 205 }, (_, i) => `f${String(i).padStart(3, "0")}.ts`);
    const result = mergeChangeLists([], paths);
    expect(result.changes).toHaveLength(200);
    expect(result.omitted).toBe(5);
    expect(result.changes[0]?.path).toBe("f000.ts");
  });
});
describe("selectNewChanges (E5)", () => {
  const a = file("a", H("1"));
  const b = file("b", H("2"));
  it("drops files that have the same snapshot value", () => {
    expect(selectNewChanges([a, b], { a: H("1"), b: H("9") })).toEqual([b]);
  });
  it("returns everything without a last sync", () => {
    expect(selectNewChanges([a, b], undefined)).toEqual([a, b]);
  });
  it("does not read the prototype", () => {
    const c = file("constructor", "other");
    expect(selectNewChanges([c], {})).toEqual([c]);
  });
});
describe("pickMapFiles and fingerprint", () => {
  it("picks existing JS and TS files, sorted", () => {
    const files = [
      file("z.ts", H("1")),
      file("a.MJS", H("1")),
      file("old.ts", "deleted", "deleted"),
      file("README.md", H("1")),
      file("src/x.tsx", H("1"), "new"),
      file("noext", H("1")),
      file("dir.ts/readme", H("1")),
    ];
    expect(pickMapFiles(files)).toEqual(["a.MJS", "src/x.tsx", "z.ts"]);
  });
  it("gives the same fingerprint for the same content in any order, and a different one for other content", () => {
    const a = file("a.ts", H("1"));
    const b = file("b.ts", H("2"));
    expect(changeFingerprint([a, b])).toBe(changeFingerprint([b, a]));
    expect(changeFingerprint([a, b])).not.toBe(changeFingerprint([a, file("b.ts", H("3"))]));
    expect(changeFingerprint([a])).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
  });
});
// Generators
const pathPool = ["src/a.ts", "src/b.tsx", "lib/c.mjs", "README.md", "img.png", "x|y.ts", "a`b.js", "p<!--q.ts", "PROJECT.md", ".seance/state.json", "z.CTS"];
const arbLongPath = fc.nat(30).map((n) => `${"p".repeat(STATE_LIMITS.maxPathChars - 15 + n)}.ts`); // 485 to 518 characters
const arbPath = fc.oneof(fc.constantFrom(...pathPool), fc.string({ maxLength: 12 }), arbLongPath);
const arbSnapshot = fc.oneof(fc.constantFrom("deleted", "other", H("1"), H("2")));
const arbKind = fc.constantFrom<ChangeKind>("modified", "new", "deleted");
const arbFile: fc.Arbitrary<ChangedFile> = fc.record({
  path: arbPath,
  added: fc.nat(10_000),
  deleted: fc.nat(10_000),
  binary: fc.boolean(),
  untracked: fc.boolean(),
  kind: arbKind,
  snapshot: arbSnapshot,
});
/** Unique paths, as the CLI produces them. */
const arbFiles = fc.array(arbFile, { maxLength: 30 }).map((files) => [...new Map(files.map((f) => [f.path, f])).values()]);
describe("P8: selectNewChanges", () => {
  it("is an ordered subset; undefined gives all; the full snapshot gives none; a differing value is kept", () => {
    fc.assert(
      fc.property(arbFiles, fc.array(fc.nat(), { maxLength: 5 }), (files, picks) => {
        expect(selectNewChanges(files, undefined)).toEqual(files);
        expect(selectNewChanges(files, buildSnapshot(files))).toEqual([]);
        // change some snapshot values
        const last = buildSnapshot(files);
        const changed = new Set<string>();
        for (const pick of picks) {
          const f = files[pick % Math.max(files.length, 1)];
          if (f === undefined) continue;
          last[f.path] = "blob:" + "f".repeat(40);
          changed.add(f.path);
        }
        const result = selectNewChanges(files, last);
        expect(result.map((f) => f.path)).toEqual(files.filter((f) => changed.has(f.path)).map((f) => f.path));
        let from = 0;
        for (const item of result) {
          from = files.indexOf(item, from);
          expect(from).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 100 },
    );
  });
});
describe("P9: mergeChangeLists and pickMapFiles", () => {
  it("sorts, has no duplicates or excluded paths, caps at 200 and counts every distinct path", () => {
    const arbTracked = fc.array(fc.record({ path: arbPath, added: fc.nat(100), deleted: fc.nat(100), binary: fc.boolean() }), { maxLength: 30 });
    const manyPaths = fc.array(fc.string({ minLength: 1, maxLength: 6 }), { maxLength: 300 });
    fc.assert(
      fc.property(arbTracked, fc.oneof(fc.array(arbPath, { maxLength: 30 }), manyPaths), (tracked, untracked) => {
        const { changes, omitted } = mergeChangeLists(tracked, untracked);
        const paths = changes.map((c) => c.path);
        expect(paths).toEqual([...paths].sort());
        expect(new Set(paths).size).toBe(paths.length);
        expect(paths.some(isExcludedPath)).toBe(false);
        expect(changes.length).toBeLessThanOrEqual(MAX_CHANGED_FILES);
        for (const path of paths) expect(path.length).toBeLessThanOrEqual(STATE_LIMITS.maxPathChars);
        // every distinct path that is not reserved is kept or omitted; a too-long path is omitted (never kept)
        const reserved = (p: string): boolean => isExcludedPath(p) && p.length <= STATE_LIMITS.maxPathChars;
        const distinct = new Set([...tracked.map((t) => t.path), ...untracked].filter((p) => !reserved(p)));
        expect(changes.length + omitted).toBe(distinct.size);
      }),
      { numRuns: 100 },
    );
  });
  it("pickMapFiles gives a sorted subset of allowed extensions without deleted files, at most 50", () => {
    const many = fc.array(fc.nat(500), { maxLength: 80 }).map((ns) => ns.map((n) => file(`d/f${n}.ts`, H("1"))));
    fc.assert(
      fc.property(fc.oneof(arbFiles, many), (files) => {
        const picked = pickMapFiles(files);
        expect(picked).toEqual([...picked].sort());
        expect(picked.length).toBeLessThanOrEqual(MAX_MAP_FILES);
        for (const path of picked) {
          expect(/\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/i.test(path)).toBe(true);
          expect(files.find((f) => f.path === path)?.kind).not.toBe("deleted");
        }
      }),
      { numRuns: 100 },
    );
  });
});
