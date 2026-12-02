// Tests for scripts/pack-bundled.mjs: the pure `isPackedFile` filter (property tests) and `copy` / `clean` in a temp folder.
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { bundledFolder, clean, copy, isPackedFile } from "./pack-bundled.mjs";

const safeSegment = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/).filter((s) => s !== "src");
const safePath = fc.array(safeSegment, { minLength: 1, maxLength: 3 });

describe("isPackedFile", () => {
  it("P1: false for a src/ segment, a .test. part or a test-support/ segment", () => {
    fc.assert(
      fc.property(safePath, safePath, fc.constantFrom("src", "test-support"), (before, after, bad) => {
        expect(isPackedFile(["dist", ...before, bad, ...after, "x.js"].join("/"))).toBe(false);
        expect(isPackedFile(["dist", ...before, "x.test.js"].join("/"))).toBe(false);
        expect(isPackedFile(["dist", ...before, "x.test.d.ts"].join("/"))).toBe(false);
      }),
    );
  });
  it("P2: true for dist/<safe segments>.js and .d.ts", () => {
    fc.assert(
      fc.property(safePath, fc.constantFrom(".js", ".d.ts", ".js.map"), (segments, ext) => {
        expect(isPackedFile(`dist/${segments.join("/")}${ext}`)).toBe(true);
      }),
    );
    expect(isPackedFile("package.json")).toBe(true);
    expect(isPackedFile("LICENSE")).toBe(true);
  });
  it("P3: false for a path with .., a leading / or a drive letter", () => {
    fc.assert(
      fc.property(safePath, safePath, (before, after) => {
        expect(isPackedFile(["dist", ...before, "..", ...after, "x.js"].join("/"))).toBe(false);
        expect(isPackedFile(`/dist/${before.join("/")}.js`)).toBe(false);
        expect(isPackedFile(`C:/dist/${before.join("/")}.js`)).toBe(false);
        expect(isPackedFile(`dist\\${before.join("\\")}.js`)).toBe(false);
      }),
    );
  });
  it("is false for other files and for an empty path", () => {
    for (const rel of ["", "README.md", "src/index.ts", ".env", "tsconfig.json", "dist", "dist/"]) expect(isPackedFile(rel)).toBe(false);
  });
});

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A fake repo root with core and ai folders (dist, src, a test file) and a LICENSE. */
async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "seance-pack-test-"));
  dirs.push(root);
  await writeFile(join(root, "LICENSE"), "MIT test license");
  for (const name of ["core", "ai"]) {
    const pkg = join(root, "packages", name);
    await mkdir(join(pkg, "dist", "test-support"), { recursive: true });
    await mkdir(join(pkg, "src"), { recursive: true });
    await writeFile(join(pkg, "package.json"), JSON.stringify({ name: `@seance/${name}` }));
    await writeFile(join(pkg, "dist", "index.js"), `export const name = "${name}";`);
    await writeFile(join(pkg, "dist", "index.d.ts"), "export declare const name: string;");
    await writeFile(join(pkg, "dist", "index.test.js"), "test");
    await writeFile(join(pkg, "dist", "test-support", "arb.js"), "helper");
    await writeFile(join(pkg, "src", "index.ts"), "source");
    await writeFile(join(pkg, ".env"), "SECRET=1");
  }
  await mkdir(join(root, "packages", "cli"), { recursive: true });
  return root;
}

describe("copy and clean", () => {
  it("copies package.json, LICENSE and dist without tests, src or .env", async () => {
    const root = await makeRoot();
    await copy(root);
    for (const name of ["core", "ai"]) {
      const target = join(bundledFolder(root), name);
      expect((await readdir(target)).sort()).toEqual(["LICENSE", "dist", "package.json"]);
      expect((await readdir(join(target, "dist"))).sort()).toEqual(["index.d.ts", "index.js"]);
      expect(await readFile(join(target, "dist", "index.js"), "utf8")).toContain(name);
    }
  });

  it("replaces an old copy", async () => {
    const root = await makeRoot();
    const old = join(bundledFolder(root), "core");
    await mkdir(join(old, "dist"), { recursive: true });
    await writeFile(join(old, "dist", "stale.js"), "old");
    await copy(root);
    expect(existsSync(join(old, "dist", "stale.js"))).toBe(false);
    expect(existsSync(join(old, "dist", "index.js"))).toBe(true);
  });

  it("replaces a symlink or junction with a real folder and leaves the link target alone", async () => {
    const root = await makeRoot();
    await mkdir(bundledFolder(root), { recursive: true });
    await symlink(join(root, "packages", "core"), join(bundledFolder(root), "core"), "junction");
    await copy(root);
    expect((await lstat(join(bundledFolder(root), "core"))).isSymbolicLink()).toBe(false);
    expect(existsSync(join(root, "packages", "core", "src", "index.ts"))).toBe(true);
    expect(existsSync(join(root, "packages", "core", "dist", "index.js"))).toBe(true);
  });

  it("clean removes a link and keeps its target", async () => {
    const root = await makeRoot();
    await mkdir(bundledFolder(root), { recursive: true });
    await symlink(join(root, "packages", "core"), join(bundledFolder(root), "core"), "junction");
    await symlink(join(root, "packages", "ai"), join(bundledFolder(root), "ai"), "junction");
    await clean(root);
    expect(existsSync(bundledFolder(root))).toBe(false);
    expect(existsSync(join(root, "packages", "core", "src", "index.ts"))).toBe(true);
    expect(existsSync(join(root, "packages", "ai", "dist", "index.js"))).toBe(true);
  });

  it("clean removes the copies and an empty node_modules, and does nothing when there are none", async () => {
    const root = await makeRoot();
    await copy(root);
    await clean(root);
    expect(existsSync(join(root, "packages", "cli", "node_modules"))).toBe(false);
    await clean(root);
  });

  it("clean keeps other packages in node_modules", async () => {
    const root = await makeRoot();
    await mkdir(join(root, "packages", "cli", "node_modules", "other"), { recursive: true });
    await copy(root);
    await clean(root);
    expect(existsSync(join(root, "packages", "cli", "node_modules", "other"))).toBe(true);
    expect(existsSync(bundledFolder(root))).toBe(false);
  });

  it("copy fails when a package was not built", async () => {
    const root = await makeRoot();
    await rm(join(root, "packages", "ai", "dist", "index.js"));
    await expect(copy(root)).rejects.toThrow(/dist\/index\.js is missing/);
  });
});
