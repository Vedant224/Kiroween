// Netlify reads each function's `config` (route path, rate limit) by parsing the source file.
// It ignores `export const config = {...} satisfies X`, so /api/* returned 404 (found in manual test, Dec 2).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const functionsDir = fileURLToPath(new URL("../functions/", import.meta.url));

describe("Netlify function config", () => {
  for (const [name, path] of [["structure", "/api/structure"], ["quiz", "/api/quiz"], ["grade", "/api/grade"]] as const) {
    it(`${name}.ts declares its route in a form Netlify can read`, () => {
      const source = readFileSync(`${functionsDir}${name}.ts`, "utf8");
      expect(source).toMatch(/export const config: FunctionConfig = \{/);
      expect(source).not.toMatch(/export const config = [^;]*satisfies/);
      expect(source).toContain(`path: "${path}"`);
    });
  }
});
