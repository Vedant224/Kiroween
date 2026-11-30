// Guard test: keeps the Babel parser and Node-only imports out of every core module except structure-map.ts,
// so the web app bundle (which imports @seance/core) stays small and browser-safe.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = dirname(fileURLToPath(import.meta.url));
const MAP_FILE = "structure-map.ts";

/** Every non-test `.ts` file directly in `packages/core/src/` (not `test-support/`). */
function sourceFiles(): { name: string; text: string }[] {
  return readdirSync(srcDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => ({ name, text: readFileSync(join(srcDir, name), "utf8") }));
}

/** The text without `String.raw` blocks: dependency-guard.ts holds a whole Node script in one, with its own import lines. */
function withoutRawStrings(text: string): string {
  return text.replace(/String\.raw`[^`]*`/g, "");
}

/** All `import ... from "..."` statements of a file as { clause, from }. Comments are not scanned for imports. */
function importStatements(text: string): { clause: string; from: string }[] {
  const found: { clause: string; from: string }[] = [];
  for (const match of text.matchAll(/^import\s+([^;]*?)\s+from\s+"([^"]+)";?/gms)) {
    found.push({ clause: match[1] ?? "", from: match[2] ?? "" });
  }
  return found;
}

/** True when the import brings in at least one value (not `import type` and not only `{ type A }` names). */
function importsAValue(clause: string): boolean {
  if (/^type\s/.test(clause)) return false;
  const names = clause.replace(/[{}]/g, ",").split(",").map((part) => part.trim()).filter((part) => part !== "");
  return names.some((part) => !/^type\s/.test(part));
}

describe("core stays browser-safe", () => {
  const files = sourceFiles();

  it("finds the core modules", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((file) => file.name === MAP_FILE)).toBe(true);
    expect(files.some((file) => file.name === "map-basics.ts")).toBe(true);
  });

  it("imports @babel only in structure-map.ts", () => {
    const offenders = files.filter((file) => file.name !== MAP_FILE && /from\s+"@babel\//.test(file.text)).map((file) => file.name);
    expect(offenders).toEqual([]);
    const map = files.find((file) => file.name === MAP_FILE);
    expect(map?.text).toContain('from "@babel/parser"');
  });

  it("imports values from structure-map.js only in structure-map's own re-exports", () => {
    const offenders = files
      .filter((file) => file.name !== MAP_FILE)
      .filter((file) => importStatements(file.text).some((i) => i.from === "./structure-map.js" && importsAValue(i.clause)))
      .map((file) => file.name);
    expect(offenders).toEqual([]);
  });

  it("imports no node: module", () => {
    const offenders = files
      .map((file) => ({ name: file.name, text: withoutRawStrings(file.text) }))
      .filter((file) => /^import[^\n]*"node:/m.test(file.text) || importStatements(file.text).some((i) => i.from.startsWith("node:")))
      .map((file) => file.name);
    expect(offenders).toEqual([]);
  });

  it("sets sideEffects to false in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(srcDir, "..", "package.json"), "utf8")) as { sideEffects?: unknown };
    expect(pkg.sideEffects).toBe(false);
  });

  it("the import checker spots a value import and ignores type imports", () => {
    expect(importsAValue("{ a, type B }")).toBe(true);
    expect(importsAValue("{ type A, type B }")).toBe(false);
    expect(importsAValue("type { A }")).toBe(false);
    expect(importStatements('import type { A } from "./x.js";\nimport { b } from "./y.js";').map((i) => i.from)).toEqual(["./x.js", "./y.js"]);
  });
});
