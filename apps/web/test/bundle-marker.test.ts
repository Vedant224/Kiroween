// Keeps the bundle check honest: the Babel text that scripts/check-bundle.mjs looks for must still exist in the installed @babel/parser.
// If a Babel update rewords the message, the check would pass on a bundle that contains Babel; this test fails first.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "check-bundle.mjs");

/** The `BABEL_MARKER` string literal of the script, read from its source so the test and the script share one copy. */
function markerFromScript(): string | undefined {
  return /const BABEL_MARKER = "([^"]+)";/.exec(readFileSync(scriptPath, "utf8"))?.[1];
}

describe("bundle check marker", () => {
  it("is defined in check-bundle.mjs", () => {
    expect(markerFromScript()?.length).toBeGreaterThan(10);
  });

  it("still appears in the installed @babel/parser", () => {
    const marker = markerFromScript() ?? "";
    const parserFile = createRequire(import.meta.url).resolve("@babel/parser");
    expect(readFileSync(parserFile, "utf8").includes(marker)).toBe(true);
  });
});
