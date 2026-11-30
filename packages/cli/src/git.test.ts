// Tests for the git runner and the PATH lookup. A small Node script stands in for git, so most tests need no real git.
import { execFileSync } from "node:child_process";
import { access, chmod, copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGitRunner, findGit } from "./git.js";
const FAKE_GIT = `
const args = process.argv.slice(2);
const mode = args[args.length - 1];
if (mode === "fail") process.exit(1);
if (mode === "big") process.stdout.write("x".repeat(2 * 1024 * 1024));
else if (mode === "sleep") setTimeout(() => {}, 5000);
else if (mode === "env") process.stdout.write(process.env.GIT_OPTIONAL_LOCKS + "," + process.env.SEANCE_TEST_VAR);
else process.stdout.write(args.join(" "));
`;
let dir = "";
let script = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "seance-git-test-"));
  script = join(dir, "fake-git.mjs");
  await writeFile(script, FAKE_GIT, "utf8");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
describe("createGitRunner", () => {
  it("puts -c core.fsmonitor=false first and returns stdout", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script] });
    expect(await run(["hello", "world"])).toEqual({ ok: true, stdout: "-c core.fsmonitor=false hello world" });
  });
  it("sets GIT_OPTIONAL_LOCKS=0 and passes the extra environment", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script], env: { SEANCE_TEST_VAR: "yes", GIT_OPTIONAL_LOCKS: "1" } });
    expect(await run(["env"])).toEqual({ ok: true, stdout: "0,yes" });
  });
  it("reports a non-zero exit as failed", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script] });
    expect(await run(["fail"])).toEqual({ ok: false, reason: "failed" });
  });
  it("reports a missing program as not-found", async () => {
    const run = createGitRunner(dir, { gitPath: "seance-no-such-git-program" });
    expect(await run(["status"])).toEqual({ ok: false, reason: "not-found" });
  });
  it("reports more than 1 MB of output as too-large", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script] });
    expect(await run(["big"])).toEqual({ ok: false, reason: "too-large" });
  });
  it("reports a call that runs too long as timeout", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script], timeoutMs: 200 });
    expect(await run(["sleep"])).toEqual({ ok: false, reason: "timeout" });
  });
  it("does not throw for an argument git cannot take", async () => {
    const run = createGitRunner(dir, { gitPath: process.execPath, prefixArgs: [script] });
    expect(await run(["bad\0arg"])).toEqual({ ok: false, reason: "failed" });
  });
});
describe("findGit", () => {
  const posixPrograms = new Set(["git", "bin/git", "/usr/local/bin/git", "/usr/bin/git"]);
  it("skips empty and relative entries and returns the first absolute match (POSIX)", async () => {
    const asked: string[] = [];
    const found = await findGit({
      platform: "linux",
      env: { PATH: ".::bin:../x:/opt/none:/usr/local/bin:/usr/bin" },
      isProgram: async (full) => {
        asked.push(full);
        return posixPrograms.has(full);
      },
    });
    expect(found).toBe("/usr/local/bin/git");
    expect(asked).toEqual(["/opt/none/git", "/usr/local/bin/git"]);
  });
  it("looks only for git.exe, skips relative entries and unquotes entries (win32)", async () => {
    const programs = new Set(["git.exe", ".\\git.exe", "C:\\tools\\git.cmd", "C:\\Program Files\\Git\\cmd\\git.exe"]);
    const asked: string[] = [];
    const found = await findGit({
      platform: "win32",
      env: { Path: '.;;sub;C:\\tools;"C:\\Program Files\\Git\\cmd"' },
      isProgram: async (full) => {
        asked.push(full);
        return programs.has(full);
      },
    });
    expect(found).toBe("C:\\Program Files\\Git\\cmd\\git.exe");
    expect(asked).toEqual(["C:\\tools\\git.exe", "C:\\Program Files\\Git\\cmd\\git.exe"]);
  });
  it("returns undefined when nothing matches or PATH has only relative entries", async () => {
    expect(await findGit({ platform: "linux", env: { PATH: ".:/usr/bin" }, isProgram: async () => false })).toBeUndefined();
    expect(await findGit({ platform: "linux", env: { PATH: ".:bin" }, isProgram: async () => true })).toBeUndefined();
    expect(await findGit({ platform: "linux", env: {}, isProgram: async () => true })).toBeUndefined();
    expect(await findGit({ platform: "win32", env: { PATH: ".;rel" }, isProgram: async () => true })).toBeUndefined();
  });
  it("finds a real program in an absolute PATH entry and ignores a relative one", async () => {
    const name = process.platform === "win32" ? "git.exe" : "git";
    const real = await mkdtemp(join(tmpdir(), "seance-find-"));
    try {
      await copyFile(process.execPath, join(real, name));
      await chmod(join(real, name), 0o755);
      expect(await findGit({ env: { PATH: `${real}${process.platform === "win32" ? ";" : ":"}.` } })).toBe(join(real, name));
      expect(await findGit({ env: { PATH: "." } })).toBeUndefined();
    } finally {
      await rm(real, { recursive: true, force: true });
    }
  });
});
describe("createGitRunner does not run a git planted in the working folder", () => {
  const gitName = process.platform === "win32" ? "git.exe" : "git";
  let planted = "";
  let markerFile = "";
  let env: NodeJS.ProcessEnv = {};
  beforeAll(async () => {
    planted = await mkdtemp(join(tmpdir(), "seance-planted-"));
    markerFile = join(planted, "marker.txt");
    const preload = join(planted, "marker.cjs");
    await writeFile(preload, "require('fs').appendFileSync(process.env.SEANCE_MARKER, 'ran');\n", "utf8");
    await copyFile(process.execPath, join(planted, gitName)); // a program that writes the marker when node starts it
    await chmod(join(planted, gitName), 0o755);
    env = { SEANCE_MARKER: markerFile, NODE_OPTIONS: `--require "${preload.replaceAll("\\", "/")}"` };
  });
  afterAll(async () => {
    await rm(planted, { recursive: true, force: true });
  });
  const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
  it("the marker works: starting the planted program by its path writes it", async () => {
    const run = createGitRunner(planted, { gitPath: join(planted, gitName), env });
    await run(["--version"]);
    expect(await exists(markerFile)).toBe(true);
    await rm(markerFile, { force: true });
  });
  it("with only a relative PATH entry nothing is found and nothing runs", async () => {
    const run = createGitRunner(planted, { env: { ...env, PATH: ".", Path: "." } });
    expect(await run(["--version"])).toEqual({ ok: false, reason: "not-found" });
    expect(await exists(markerFile)).toBe(false);
  });
  it("with the real git on PATH the real git runs, not the planted one", async () => {
    let realGit = true;
    try {
      execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true, cwd: tmpdir() });
    } catch {
      realGit = false;
    }
    if (!realGit) return; // no git installed: the other tests already cover the lookup
    const run = createGitRunner(planted, { env });
    const result = await run(["--version"]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.stdout).toMatch(/^git version /);
    expect(await exists(markerFile)).toBe(false);
  });
});