// Tests for the auto section text: examples E6, E7, E8, the row and length caps, and properties P4, P5, P6.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AUTO_END, AUTO_START, mergeAutoSections } from "./markers.js";
import type { ChangeKind, ChangedFile } from "./sync-changes.js";
import { ENTRY_PATTERN, cleanInline, formatChangelogEntry, parseChangelog, renderAutoBody, type SyncSummary } from "./sync-render.js";
function file(path: string, kind: ChangeKind, added = 0, deleted = 0, binary = false): ChangedFile {
  return { path, added, deleted, binary, untracked: kind === "new", kind, snapshot: kind === "deleted" ? "deleted" : `blob:${"1".repeat(40)}` };
}
const COMMIT = "abc1234" + "0".repeat(33);
const e6: SyncSummary = {
  date: "2026-11-30",
  time: "14:05",
  commit: COMMIT,
  uncommitted: true,
  files: [file("src/a.ts", "modified", 30, 2), file("src/b.css", "new"), file("src/old.ts", "deleted", 0, 12)],
  omitted: 0,
  exportsByPath: { "src/a.ts": ["add", "sub"] },
  questionCount: 5,
};
describe("formatChangelogEntry (E6)", () => {
  it("writes the stat, the new and deleted counts and the paths", () => {
    expect(formatChangelogEntry(e6)).toBe(
      "- 2026-11-30 14:05, `abc1234` + uncommitted: 3 files (+30 -14, 1 new, 1 deleted): `src/a.ts`, `src/b.css`, `src/old.ts`",
    );
  });
  it("counts omitted paths and says no commits yet", () => {
    const summary: SyncSummary = { ...e6, commit: null, uncommitted: false, files: [file("x.ts", "modified", 1, 0)], omitted: 4 };
    expect(formatChangelogEntry(summary)).toBe("- 2026-11-30 14:05, no commits yet: 5 files (+1 -0): `x.ts` and 4 more");
  });
  it("uses 'file' for one file and no uncommitted label for a clean tree", () => {
    const summary: SyncSummary = { ...e6, uncommitted: false, files: [file("x.ts", "modified", 1, 0)] };
    expect(formatChangelogEntry(summary)).toBe("- 2026-11-30 14:05, `abc1234`: 1 file (+1 -0): `x.ts`");
  });
  it("cuts a long entry to 300 code points ending in ...", () => {
    const long = (c: string) => `${c.repeat(200)}`;
    const summary: SyncSummary = { ...e6, files: [file(long("a"), "modified", 1, 1), file(long("b"), "modified"), file(long("c"), "modified")] };
    const entry = formatChangelogEntry(summary);
    expect(Array.from(entry)).toHaveLength(300);
    expect(entry.endsWith("...")).toBe(true);
  });
});
describe("renderAutoBody (E7)", () => {
  it("renders the latest change and the changelog", () => {
    const previous = ["- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`"];
    const expected = [
      "## Latest change",
      "Synced 2026-11-30 14:05, `abc1234` + uncommitted. Quiz: 5 questions saved, run `seance quiz`.",
      "",
      "| File | Change | Exports |",
      "|---|---|---|",
      "| `src/a.ts` | +30 -2 | `add`, `sub` |",
      "| `src/b.css` | new |  |",
      "| `src/old.ts` | deleted |  |",
      "",
      "## Changelog",
      "- 2026-11-30 14:05, `abc1234` + uncommitted: 3 files (+30 -14, 1 new, 1 deleted): `src/a.ts`, `src/b.css`, `src/old.ts`",
      "- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`",
      "",
    ].join("\n");
    expect(renderAutoBody(e6, previous)).toBe(expected);
  });
  it("limits the table to 20 rows and adds the 'And r more files.' line", () => {
    const files = Array.from({ length: 23 }, (_, i) => file(`src/f${String(i).padStart(2, "0")}.ts`, "new"));
    const body = renderAutoBody({ ...e6, files, omitted: 2 }, []);
    expect(body.split("\n").filter((line) => line.startsWith("| `"))).toHaveLength(20);
    expect(body).toContain("\nAnd 5 more files.\n\n## Changelog\n");
    expect(body).not.toContain("src/f20.ts` |");
  });
  it("says when there is no quiz and uses the singular for one question", () => {
    expect(renderAutoBody({ ...e6, questionCount: 0 }, [])).toContain("Quiz: none (no JS or TS file changed).");
    expect(renderAutoBody({ ...e6, questionCount: 1 }, [])).toContain("Quiz: 1 question saved, run `seance quiz`.");
  });
  it("shows at most 8 export names and says how many are left", () => {
    const names = Array.from({ length: 10 }, (_, i) => `n${i}`);
    const body = renderAutoBody({ ...e6, files: [file("a.ts", "modified", 1, 1)], exportsByPath: { "a.ts": names } }, []);
    expect(body).toContain("| `a.ts` | +1 -1 | `n0`, `n1`, `n2`, `n3`, `n4`, `n5`, `n6`, `n7` +2 more |");
  });
  it("keeps at most 9 earlier entries and drops entries with comment markers", () => {
    const previous = Array.from({ length: 12 }, (_, i) => `- 2026-11-${String(10 + i)} 09:00, \`0000000\`: 1 file (+1 -0): \`a.ts\``);
    const body = renderAutoBody(e6, ["- 2026-11-01 09:00, x <!-- y", ...previous]);
    expect(body.split("\n").filter((line) => ENTRY_PATTERN.test(line))).toHaveLength(10);
    expect(body).not.toContain("<!--");
  });
});
describe("cleanInline (E8)", () => {
  it("removes comment markers until none is left, escapes pipes and backticks, and replaces control characters", () => {
    expect(cleanInline("a|b`c<!<!---->-->\u0007d")).toBe("a\\|b'c<! d");
  });
  it("cuts to 200 code points", () => {
    expect(Array.from(cleanInline("😀".repeat(300)))).toHaveLength(200);
  });
});
describe("parseChangelog", () => {
  it("reads entries after the heading only, also with CRLF", () => {
    const body = ["- 2026-01-01 00:00, `x`: 1 file (+1 -0)", "## Changelog", "text", "- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`", "- not an entry", ""].join("\r\n");
    expect(parseChangelog(body)).toEqual(["- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`"]);
  });
  it("returns nothing without a heading", () => {
    expect(parseChangelog("- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`\n")).toEqual([]);
  });
});
// Generators
const pathPool = ["src/a.ts", "src/b.tsx", "lib/c.mjs", "README.md", "img.png", "x|y.ts", "a`b.js", "p<!--q.ts", "a-->b", "a\nb\r\nc", "<!<!---->-->"];
const arbPath = fc.oneof(fc.constantFrom(...pathPool), fc.string({ maxLength: 250 }));
const arbFile: fc.Arbitrary<ChangedFile> = fc
  .record({ path: arbPath, added: fc.nat(10_000), deleted: fc.nat(10_000), binary: fc.boolean(), kind: fc.constantFrom<ChangeKind>("modified", "new", "deleted") })
  .map((f) => ({ ...f, untracked: f.kind === "new", snapshot: f.kind === "deleted" ? "deleted" : `blob:${"2".repeat(40)}` }));
const arbName = fc.oneof(fc.constantFrom("add", "a|b", "<!--", "-->", "x`y"), fc.string({ maxLength: 20 }));
const arbSummary: fc.Arbitrary<SyncSummary> = fc
  .record({
    files: fc.array(arbFile, { maxLength: 30 }),
    omitted: fc.integer({ min: 0, max: 300 }),
    commit: fc.option(fc.stringMatching(/^[0-9a-f]{40}$/), { nil: null }),
    uncommitted: fc.boolean(),
    exports: fc.array(fc.array(arbName, { maxLength: 12 }), { maxLength: 30 }),
    questionCount: fc.integer({ min: 0, max: 5 }),
  })
  .map(({ files, exports, ...rest }) => ({
    ...rest,
    date: "2026-11-30",
    time: "14:05",
    files,
    exportsByPath: Object.fromEntries(files.map((f, i) => [f.path, exports[i] ?? []])),
  }));
const arbPrevious = (summary: fc.Arbitrary<SyncSummary>) => fc.array(summary.map(formatChangelogEntry), { maxLength: 15 });
describe("P4: renderAutoBody", () => {
  it("is deterministic, ends in a newline, has no CR or comment marker, at most 20 rows and 10 entries, and merges", () => {
    fc.assert(
      fc.property(arbSummary, arbPrevious(arbSummary), (summary, previous) => {
        const body = renderAutoBody(summary, previous);
        expect(renderAutoBody(summary, previous)).toBe(body);
        expect(body.endsWith("\n")).toBe(true);
        expect(body).not.toMatch(/\r|<!--|-->/);
        const lines = body.split("\n");
        expect(lines.filter((line) => line.startsWith("| `")).length).toBeLessThanOrEqual(20);
        expect(lines.filter((line) => ENTRY_PATTERN.test(line)).length).toBeLessThanOrEqual(10);
        expect(mergeAutoSections(`${AUTO_START}\n${AUTO_END}\n`, body).status).toBe("ok");
      }),
      { numRuns: 100 },
    );
  });
});
describe("P5: changelog round trip", () => {
  it("parseChangelog reads back the new entry and the first 9 earlier ones", () => {
    fc.assert(
      fc.property(arbSummary, arbPrevious(arbSummary), (summary, previous) => {
        expect(parseChangelog(renderAutoBody(summary, previous))).toEqual([formatChangelogEntry(summary), ...previous.slice(0, 9)]);
      }),
      { numRuns: 100 },
    );
  });
});
describe("P6: formatChangelogEntry", () => {
  it("is one line of at most 300 code points that matches ENTRY_PATTERN", () => {
    fc.assert(
      fc.property(arbSummary, (summary) => {
        const entry = formatChangelogEntry(summary);
        expect(entry).not.toMatch(/[\r\n]/);
        expect(Array.from(entry).length).toBeLessThanOrEqual(300);
        expect(ENTRY_PATTERN.test(entry)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
