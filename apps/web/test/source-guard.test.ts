// Source guard (requirements 1.6, 10.1, 10.2): the web source must not contain ways to inject HTML or code,
// src/lib must stay free of browser globals except api.ts and storage.ts, and index.css must match THEME.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEME } from "../src/lib/theme.js";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(webDir, "src");

/** Every file under a folder, as a path relative to the web folder with forward slashes. */
function walk(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) found.push(...walk(full));
    else found.push(relative(webDir, full).replace(/\\/g, "/"));
  }
  return found;
}

const read = (relPath: string): string => readFileSync(join(webDir, relPath), "utf8");
const srcFiles = walk(srcDir).filter((file) => /\.(ts|tsx|css|md)$/.test(file));
const scanned = [...srcFiles, "index.html"];

const FORBIDDEN = [
  "dangerouslySetInnerHTML",
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "document.write",
  "eval(",
  "new Function",
  "href={",
  "src={",
  "import.meta.env.VITE_",
];

describe("web source guard", () => {
  it("finds the source files", () => {
    expect(srcFiles.length).toBeGreaterThan(5);
  });

  for (const word of FORBIDDEN) {
    it(`has no "${word}" in src/ or index.html`, () => {
      const offenders = scanned.filter((file) => read(file).includes(word));
      expect(offenders).toEqual([]);
    });
  }

  it("keeps browser globals and fetch out of src/lib except api.ts and storage.ts", () => {
    const libFiles = srcFiles.filter((file) => file.startsWith("src/lib/") && /\.tsx?$/.test(file) && !file.endsWith(".test.ts"));
    expect(libFiles.length).toBeGreaterThan(0);
    const allowed = new Set(["src/lib/api.ts", "src/lib/storage.ts"]);
    const offenders: string[] = [];
    for (const file of libFiles) {
      if (allowed.has(file)) continue;
      const text = read(file);
      for (const word of ["window.", "document.", "localStorage", "fetch("]) {
        if (text.includes(word)) offenders.push(`${file}: ${word}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps React out of src/lib", () => {
    const offenders = srcFiles
      .filter((file) => file.startsWith("src/lib/"))
      .filter((file) => /from\s+"react(-dom)?(\/[^"]*)?"/.test(read(file)));
    expect(offenders).toEqual([]);
  });
});

describe("index.css matches THEME", () => {
  const css = read("src/index.css");
  for (const [name, hex] of Object.entries(THEME)) {
    const kebab = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    it(`defines --color-${kebab}: ${hex}`, () => {
      expect(css).toContain(`--color-${kebab}: ${hex};`);
    });
  }
});
