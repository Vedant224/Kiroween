// Integration tests for `seance sync` on real temporary git repos (under the OS temp dir). Git runs through execFile with an
// empty global config. The whole suite is skipped when git is not installed.
import { execFile, execFileSync } from "node:child_process";
import { access, appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { AUTO_END, AUTO_START, QuizItemSchema, SeanceStateSchema } from "@seance/core";
import type { SeanceState } from "@seance/core";
import { createGitRunner } from "../git.js";
import { REAL_WRITE_OPS } from "../init-fs.js";
import { runSync, type SyncOptions } from "./sync.js";
const run = promisify(execFile);
function hasGit(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}
const GIT_AVAILABLE = hasGit();
const NOW = new Date(2026, 10, 30, 14, 5, 0); // local time: 2026-11-30 14:05
const OUTSIDE_BEFORE = "# Demo\n\nSome intro text.\n\n";
const OUTSIDE_AFTER = "\nText after the section.\n";
const PROJECT = `${OUTSIDE_BEFORE}${AUTO_START}\n_Auto section placeholder._\n${AUTO_END}\n${OUTSIDE_AFTER}`;
const MATH_V1 = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
const MATH_V2 = `${MATH_V1}export function sub(a: number, b: number): number {\n  return a - b;\n}\nexport function mul(a: number, b: number): number {\n  return a * b;\n}\n`;
const INDEX_V1 = 'import { add } from "./math.js";\nexport function one(): number {\n  return add(1, 0);\n}\n';
const INDEX_V2 = 'import { add, sub } from "./math.js";\nexport function total(x: number): number {\n  return add(x, sub(x, 1));\n}\nexport async function load(): Promise<number> {\n  return total(2);\n}\n';
let scratch = "";
let env: NodeJS.ProcessEnv = {};
const dirs: string[] = [];
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "seance-sync-config-"));
  dirs.push(scratch);
  const config = join(scratch, "empty.gitconfig");
  await writeFile(config, "", "utf8");
  env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: tmpdir() };
});
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  scratch = "";
});
async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: dir,
    env: { ...process.env, ...env },
    windowsHide: true,
  });
  return stdout.trim();
}
async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "seance-sync-test-"));
  dirs.push(dir);
  return dir;
}
async function write(dir: string, path: string, text: string): Promise<void> {
  await mkdir(join(dir, ...path.split("/").slice(0, -1)), { recursive: true });
  await writeFile(join(dir, ...path.split("/")), text, "utf8");
}
const read = (dir: string, path: string): Promise<string> => readFile(join(dir, ...path.split("/")), "utf8");
/** A repo with one commit (README.md, src/math.ts v1, src/index.ts v1) and a PROJECT.md that is not committed. */
async function makeRepo(): Promise<string> {
  const dir = await makeDir();
  await git(dir, "init", "-q");
  await write(dir, "README.md", "# Demo\n");
  await write(dir, "src/math.ts", MATH_V1);
  await write(dir, "src/index.ts", INDEX_V1);
  await git(dir, "add", "README.md", "src");
  await git(dir, "commit", "-q", "-m", "first");
  await write(dir, "PROJECT.md", PROJECT);
  return dir;
}
async function editBoth(dir: string): Promise<void> {
  await write(dir, "src/math.ts", MATH_V2);
  await write(dir, "src/index.ts", INDEX_V2);
}
interface Outcome {
  code: number;
  lines: string[];
}
async function sync(dir: string, options: SyncOptions = {}, extra: { git?: ReturnType<typeof createGitRunner>; fs?: Parameters<typeof runSync>[1]["fs"] } = {}): Promise<Outcome> {
  const lines: string[] = [];
  const code = await runSync({ dir, ...options }, { cwd: process.cwd(), out: (line) => lines.push(line), now: () => NOW, git: extra.git ?? createGitRunner(dir, { env }), fs: extra.fs });
  return { code, lines };
}
async function readState(dir: string): Promise<SeanceState> {
  return SeanceStateSchema.parse(JSON.parse(await read(dir, ".seance/state.json"))) as SeanceState;
}
describe.skipIf(!GIT_AVAILABLE)("seance sync on git repos", { timeout: 60_000 }, () => {
  it("I1: first sync lists the changed files, keeps the outside text and saves a pending quiz", async () => {
    const dir = await makeRepo();
    await editBoth(dir);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines.length).toBeLessThanOrEqual(6);
    expect(result.lines.every((line) => line.startsWith("seance sync: "))).toBe(true);
    expect(result.lines).toContain("seance sync: PROJECT.md updated");
    const text = await read(dir, "PROJECT.md");
    expect(text.startsWith(OUTSIDE_BEFORE + AUTO_START)).toBe(true);
    expect(text.endsWith(AUTO_END + "\n" + OUTSIDE_AFTER)).toBe(true);
    expect(text).toContain("| `src/math.ts` |");
    expect(text).toContain("`add`, `mul`, `sub`");
    expect(text).toContain("## Changelog\n- 2026-11-30 14:05, `");
    const head = await git(dir, "rev-parse", "HEAD");
    const state = await readState(dir);
    expect(state.lastSync?.commit).toBe(head);
    expect(Object.keys(state.lastSync?.files ?? {})).toEqual(["src/index.ts", "src/math.ts"]);
    expect(state.pendingQuiz?.files).toEqual(["src/index.ts", "src/math.ts"]);
    const questions = state.pendingQuiz?.questions ?? [];
    expect(questions.length).toBeGreaterThanOrEqual(1);
    expect(questions.length).toBeLessThanOrEqual(5);
    for (const question of questions) expect(QuizItemSchema.safeParse(question).success).toBe(true);
    expect(state.pendingQuiz?.uncommitted).toBe(true);
  });
  it("I2: a second sync without edits changes nothing", async () => {
    const dir = await makeRepo();
    await editBoth(dir);
    await sync(dir);
    const project = await read(dir, "PROJECT.md");
    const state = await read(dir, ".seance/state.json");
    const second = await sync(dir);
    expect(second).toEqual({ code: 0, lines: ["seance sync: no new changes since the last sync"] });
    expect(await read(dir, "PROJECT.md")).toBe(project);
    expect(await read(dir, ".seance/state.json")).toBe(state);
  });
  it("I3: an uncommitted edit and an untracked file are both listed with the uncommitted label", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    await write(dir, "src/new.ts", "export const NEW = 1;\n");
    const result = await sync(dir);
    expect(result.lines[0]).toBe("seance sync: 2 changed files since the last sync (+6 -0)");
    const text = await read(dir, "PROJECT.md");
    expect(text).toContain("+ uncommitted: 2 files (+6 -0, 1 new): `src/math.ts`, `src/new.ts`");
  });
  it("I4: committing the same edits adds nothing; editing one file again reports only that file", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    await write(dir, "src/new.ts", "export const NEW = 1;\n");
    await sync(dir);
    await git(dir, "add", "src");
    await git(dir, "commit", "-q", "-m", "second");
    expect((await sync(dir)).lines).toEqual(["seance sync: no new changes since the last sync"]);
    await write(dir, "src/new.ts", "export const NEW = 2;\nexport const OTHER = 3;\n");
    const result = await sync(dir);
    expect(result.lines[0]).toBe("seance sync: 1 changed file since the last sync (+2 -0)");
    const text = await read(dir, "PROJECT.md");
    const latest = text.slice(text.indexOf("## Latest change"), text.indexOf("## Changelog"));
    expect(latest).toContain("`src/new.ts`");
    expect(latest).not.toContain("`src/math.ts`");
    expect((await readState(dir)).lastSync?.commit).toBe(await git(dir, "rev-parse", "HEAD"));
  });
  it("I5: works on a detached HEAD", async () => {
    const dir = await makeRepo();
    await git(dir, "checkout", "-q", "--detach");
    await write(dir, "src/math.ts", MATH_V2);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines[0]).toContain("1 changed file since the last sync");
    expect(await read(dir, "PROJECT.md")).toContain("`src/math.ts`");
  });
  it("I6: a repo without commits reports every file as new", async () => {
    const dir = await makeDir();
    await git(dir, "init", "-q");
    await write(dir, "a.ts", MATH_V1);
    await write(dir, "b.ts", INDEX_V1.replace("./math.js", "./a.js"));
    await write(dir, "PROJECT.md", PROJECT);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    const text = await read(dir, "PROJECT.md");
    expect(text).toContain("Synced 2026-11-30 14:05, no commits yet.");
    expect(text).toContain("| `a.ts` | new |");
    expect(text).toContain("| `b.ts` | new |");
    expect((await readState(dir)).lastSync?.commit).toBeNull();
  });
  it("I7: outside a git repo or without git nothing is written", async () => {
    const dir = await makeDir();
    await write(dir, "PROJECT.md", PROJECT);
    expect(await sync(dir)).toEqual({ code: 0, lines: ["seance sync: not a git repository; nothing synced"] });
    const missing = await sync(dir, {}, { git: createGitRunner(dir, { gitPath: "seance-no-such-git" }) });
    expect(missing).toEqual({ code: 0, lines: ["seance sync: git not found; nothing synced"] });
    expect((await readdir(dir)).sort()).toEqual(["PROJECT.md"]);
    expect(await read(dir, "PROJECT.md")).toBe(PROJECT);
  });
  it("I8: a PROJECT.md that cannot be used stays as it is and the state is still saved", async () => {
    const latin1 = Buffer.concat([Buffer.from(`${OUTSIDE_BEFORE}caf`), Buffer.from([0xe9]), Buffer.from(`\n${AUTO_START}\nx\n${AUTO_END}\n`)]);
    const cases: { name: string; bytes: Buffer; line: string }[] = [
      { name: "latin1", bytes: latin1, line: "seance sync: PROJECT.md skipped (not a regular UTF-8 file under 1 MB)" },
      { name: "no markers", bytes: Buffer.from("# Demo\n\nNo markers here.\n"), line: "seance sync: PROJECT.md has no seance:auto section; run seance init" },
      { name: "two starts", bytes: Buffer.from(`${AUTO_START}\n${AUTO_START}\n${AUTO_END}\n`), line: "seance sync: PROJECT.md has a broken seance:auto section; fix the markers by hand" },
    ];
    for (const item of cases) {
      const dir = await makeRepo();
      await writeFile(join(dir, "PROJECT.md"), item.bytes);
      await write(dir, "src/math.ts", MATH_V2);
      const result = await sync(dir);
      expect(result.code, item.name).toBe(0);
      expect(result.lines, item.name).toContain(item.line);
      expect(await readFile(join(dir, "PROJECT.md")), item.name).toEqual(item.bytes);
      expect((await readState(dir)).lastSync?.files, item.name).toHaveProperty(["src/math.ts"]);
    }
  });
  it("I9: an invalid state file is left alone, PROJECT.md is still updated", async () => {
    const dir = await makeRepo();
    await write(dir, ".seance/state.json", "{");
    await write(dir, "src/math.ts", MATH_V2);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines).toContain("seance sync: .seance/state.json is invalid; fix or delete it (quiz not saved)");
    expect(await read(dir, ".seance/state.json")).toBe("{");
    expect(await read(dir, "PROJECT.md")).toContain("`src/math.ts`");
  });
  it("I10: 205 changed files are capped at 200, and a 150 KB JS file does not stop the sync", async () => {
    const dir = await makeRepo();
    for (let i = 0; i < 204; i += 1) await write(dir, `gen/f${String(i).padStart(3, "0")}.txt`, `${i}\n`);
    await write(dir, "big.js", `// ${"x".repeat(150_000)}\nexport const big = 1;\n`);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines[0]).toBe("seance sync: 205 changed files since the last sync (+0 -0)");
    const text = await read(dir, "PROJECT.md");
    expect(text).toContain("205 files (+0 -0, 200 new): `big.js`, `gen/f000.txt`, `gen/f001.txt` and 202 more");
    expect(text).toContain("And 185 more files.");
    expect(Object.keys((await readState(dir)).lastSync?.files ?? {})).toHaveLength(200);
    expect((await readState(dir)).pendingQuiz).toBeUndefined();
    expect(result.lines).toContain("seance sync: no JS or TS changes to quiz on");
  });
  it("I11: --dry-run writes nothing; a failed rename gives exit 1 and leaves no temp file", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    const dry = await sync(dir, { dryRun: true });
    expect(dry.code).toBe(0);
    expect(dry.lines.join("\n")).toContain("## Latest change");
    expect(dry.lines.at(-1)).toMatch(/^seance sync: dry run, \d+ quiz questions, nothing written$/);
    expect(await read(dir, "PROJECT.md")).toBe(PROJECT);
    expect((await readdir(dir)).sort()).toEqual([".git", "PROJECT.md", "README.md", "src"]);
    const failing = await sync(dir, {}, {
      fs: {
        rename: async (_from, to) => {
          if (to.endsWith("PROJECT.md")) throw Object.assign(new Error("denied"), { code: "EACCES" });
        },
      },
    });
    expect(failing.code).toBe(1);
    expect(failing.lines).toContain("seance sync: could not write PROJECT.md: EACCES");
    expect((await readdir(dir)).filter((name) => name.includes("seance-tmp"))).toEqual([]);
    expect(await read(dir, "PROJECT.md")).toBe(PROJECT);
  });
  it("prints a line when the last synced commit is gone and compares with HEAD", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    await write(dir, ".seance/state.json", JSON.stringify({ schemaVersion: 1, lastSync: { at: "2026-11-29T10:00:00.000Z", commit: "1".repeat(40), files: {} } }));
    const result = await sync(dir);
    expect(result.lines).toContain("seance sync: last synced commit not found, comparing with HEAD");
    expect(result.lines).toContain("seance sync: PROJECT.md updated");
  });
  it("keeps the earlier pending quiz when the new change has no JS or TS file", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    await sync(dir);
    const before = (await readState(dir)).pendingQuiz;
    await write(dir, "notes.md", "hello\n");
    const result = await sync(dir);
    expect(result.lines).toContain("seance sync: no JS or TS changes to quiz on");
    const after = await readState(dir);
    expect(after.pendingQuiz).toEqual(before);
    expect(Object.keys(after.lastSync?.files ?? {})).toEqual(["notes.md", "src/math.ts"]);
  });
  it("keeps unknown state keys and the earlier changelog entries", async () => {
    const dir = await makeRepo();
    await write(dir, ".seance/state.json", JSON.stringify({ schemaVersion: 1, results: [1, 2] }));
    await write(dir, "src/math.ts", MATH_V2);
    await sync(dir);
    await write(dir, "src/index.ts", INDEX_V2);
    await sync(dir);
    expect((await readState(dir))["results"]).toEqual([1, 2]);
    const text = await read(dir, "PROJECT.md");
    expect(text.split("\n").filter((line) => line.startsWith("- 2026-11-30 14:05"))).toHaveLength(2);
  });
  it("I12: the first sync on a clean tree records a baseline, so a commit made before the hook is reported next time", async () => {
    const dir = await makeRepo();
    const first = await sync(dir);
    expect(first).toEqual({ code: 0, lines: ["seance sync: no changes yet; baseline recorded for the next sync"] });
    expect(await read(dir, "PROJECT.md")).toBe(PROJECT);
    const head = await git(dir, "rev-parse", "HEAD");
    expect((await readState(dir)).lastSync).toEqual({ at: NOW.toISOString(), commit: head, files: {} });
    // A second sync without edits writes nothing (I2 after the anchor).
    const stateText = await read(dir, ".seance/state.json");
    expect(await sync(dir)).toEqual({ code: 0, lines: ["seance sync: no new changes since the last sync"] });
    expect(await read(dir, ".seance/state.json")).toBe(stateText);
    expect(await read(dir, "PROJECT.md")).toBe(PROJECT);
    // A file that is committed before the next sync is reported.
    await write(dir, "src/extra.ts", "export const EXTRA = 1;\n");
    await git(dir, "add", "src");
    await git(dir, "commit", "-q", "-m", "second");
    const third = await sync(dir);
    expect(third.lines[0]).toBe("seance sync: 1 changed file since the last sync (+1 -0)");
    expect(await read(dir, "PROJECT.md")).toContain("| `src/extra.ts` |");
    expect((await readState(dir)).lastSync?.commit).toBe(await git(dir, "rev-parse", "HEAD"));
  });
  it("I12: the baseline keeps other state fields, works without a commit, and is not written for --dry-run or an invalid state", async () => {
    const dir = await makeRepo();
    expect(await sync(dir, { dryRun: true })).toEqual({ code: 0, lines: ["seance sync: no new changes since the last sync"] });
    expect(await readdir(dir)).not.toContain(".seance");
    await write(dir, ".seance/state.json", JSON.stringify({ schemaVersion: 1, results: [1] }));
    await sync(dir);
    expect((await readState(dir))["results"]).toEqual([1]);
    const bad = await makeRepo();
    await write(bad, ".seance/state.json", "{");
    expect(await sync(bad)).toEqual({ code: 0, lines: ["seance sync: no new changes since the last sync"] });
    expect(await read(bad, ".seance/state.json")).toBe("{");
    const empty = await makeDir();
    await git(empty, "init", "-q");
    expect((await sync(empty)).lines).toEqual(["seance sync: no changes yet; baseline recorded for the next sync"]);
    expect((await readState(empty)).lastSync).toEqual({ at: NOW.toISOString(), commit: null, files: {} });
  });
  it("I12: a failed write of the baseline gives exit 1", async () => {
    const dir = await makeRepo();
    const failing = await sync(dir, {}, { fs: { rename: async () => Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" })) } });
    expect(failing).toEqual({ code: 1, lines: ["seance sync: could not write .seance/state.json: EACCES"] });
  });
  it("I13: a target folder below the repo root only counts changes inside it", async () => {
    const root = await makeDir();
    await git(root, "init", "-q");
    await write(root, "app/src/a.ts", MATH_V1);
    await write(root, "lib/b.ts", MATH_V1);
    await git(root, "add", "app", "lib");
    await git(root, "commit", "-q", "-m", "first");
    const app = join(root, "app");
    await write(app, "PROJECT.md", PROJECT);
    await write(app, "src/a.ts", MATH_V2);
    await write(app, "src/new.ts", "export const NEW = 1;\n");
    await write(root, "lib/b.ts", MATH_V2);
    await write(root, "lib/new.ts", "export const OTHER = 1;\n");
    await write(root, "top.ts", "export const TOP = 1;\n");
    const result = await sync(app);
    expect(result.lines[0]).toBe("seance sync: 2 changed files since the last sync (+6 -0)");
    expect(Object.keys((await readState(app)).lastSync?.files ?? {})).toEqual(["src/a.ts", "src/new.ts"]);
    const text = await read(app, "PROJECT.md");
    expect(text).toContain("| `src/a.ts` |");
    expect(text).not.toContain("lib/b.ts");
    expect(text).not.toContain("top.ts");
  });
  it("I14: PROJECT.md or the state file changing during the sync is not overwritten", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    const racing = (name: string, extra: string): NonNullable<Parameters<typeof runSync>[1]["fs"]> => ({
      writeFile: async (path, content) => {
        if (path.replaceAll("\\", "/").includes(name)) await appendFile(join(dir, ...name.split("/")), extra); // someone else edits the target meanwhile
        await REAL_WRITE_OPS.writeFile(path, content);
      },
    });
    const first = await sync(dir, {}, { fs: racing("PROJECT.md", "\nedited\n") });
    expect(first.code).toBe(0);
    expect(first.lines).toContain("seance sync: PROJECT.md skipped (changed during sync)");
    expect(first.lines).not.toContain("seance sync: PROJECT.md updated");
    expect(await read(dir, "PROJECT.md")).toBe(`${PROJECT}\nedited\n`);
    expect((await readState(dir)).lastSync?.files).toHaveProperty(["src/math.ts"]);
    await write(dir, "src/index.ts", INDEX_V2);
    const stateBefore = await read(dir, ".seance/state.json");
    const second = await sync(dir, {}, { fs: racing(".seance/state.json", " ") });
    expect(second.code).toBe(0);
    expect(second.lines).toContain("seance sync: .seance/state.json skipped (changed during sync)");
    expect(await read(dir, ".seance/state.json")).toBe(`${stateBefore} `);
    expect((await readdir(join(dir, ".seance"))).filter((name) => name.includes("seance-tmp"))).toEqual([]);
  });
  it("I15: a missing PROJECT.md prints the init hint and still saves the state", async () => {
    const dir = await makeRepo();
    await rm(join(dir, "PROJECT.md"));
    await write(dir, "src/math.ts", MATH_V2);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines).toContain("seance sync: PROJECT.md not found; run seance init");
    expect(await readdir(dir)).not.toContain("PROJECT.md");
    expect((await readState(dir)).lastSync?.files).toHaveProperty(["src/math.ts"]);
  });
  it("I16: a failed write of the state file gives exit 1 after PROJECT.md was written", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    const result = await sync(dir, {}, {
      fs: {
        rename: async (from, to) => {
          if (to.endsWith("state.json")) throw Object.assign(new Error("denied"), { code: "EACCES" });
          await REAL_WRITE_OPS.rename(from, to);
        },
      },
    });
    expect(result.code).toBe(1);
    expect(result.lines).toContain("seance sync: PROJECT.md updated");
    expect(result.lines).toContain("seance sync: could not write .seance/state.json: EACCES");
    expect(await read(dir, "PROJECT.md")).toContain("`src/math.ts`");
    expect((await readdir(join(dir, ".seance"))).filter((name) => name.includes("seance-tmp"))).toEqual([]);
    await expect(access(join(dir, ".seance", "state.json"))).rejects.toThrow();
  });
  it("I17: core.fsmonitor, an external diff and a textconv driver of the repo are not run by sync", async () => {
    const dir = await makeRepo();
    const outside = await makeDir(); // the marker files live outside the repo, so they are not part of any change
    const marker = join(outside, "marker.txt");
    const script = join(outside, "marker.cjs");
    await writeFile(script, `require("node:fs").appendFileSync(${JSON.stringify(marker)}, process.argv[2] + "\\n");\n`, "utf8");
    const command = (name: string): string => `"${process.execPath.replaceAll("\\", "/")}" "${script.replaceAll("\\", "/")}" ${name}`;
    await git(dir, "config", "core.fsmonitor", command("fsmonitor"));
    await git(dir, "config", "diff.external", command("external"));
    await git(dir, "config", "diff.marker.textconv", command("textconv"));
    await write(dir, ".gitattributes", "*.ts diff=marker\n");
    await git(dir, "add", ".gitattributes");
    await git(dir, "commit", "-q", "-m", "attributes");
    await write(dir, "src/math.ts", MATH_V2);
    // Controls: the same config does run these programs when git is called the plain way.
    await git(dir, "status", "--short");
    await git(dir, "diff", "--ext-diff");
    await git(dir, "diff", "--no-ext-diff", "--textconv");
    const ran = (await readFile(marker, "utf8")).split("\n");
    expect(ran).toContain("fsmonitor");
    expect(ran).toContain("external");
    expect(ran).toContain("textconv");
    await rm(marker);
    const result = await sync(dir);
    expect(result.lines).toContain("seance sync: PROJECT.md updated");
    await expect(access(marker)).rejects.toThrow();
  });
  it("I18: a map step that throws gives no questions, not exit 1", async () => {
    const dir = await makeRepo();
    await write(dir, "src/math.ts", MATH_V2);
    const lines: string[] = [];
    const code = await runSync({ dir }, { cwd: process.cwd(), out: (line) => lines.push(line), now: () => NOW, git: createGitRunner(dir, { env }), buildMap: () => { throw new Error("same path twice"); } });
    expect(code).toBe(0);
    expect(lines).toContain("seance sync: no JS or TS changes to quiz on");
    expect(await read(dir, "PROJECT.md")).toContain("| `src/math.ts` | +6 -0 |");
    const state = await readState(dir);
    expect(state.pendingQuiz).toBeUndefined();
    expect(Object.keys(state.lastSync?.files ?? {})).toEqual(["src/math.ts"]);
  });
  it("reports a bad --dir with exit code 1", async () => {
    const dir = await makeDir();
    const result = await sync(join(dir, "missing"));
    expect(result).toEqual({ code: 1, lines: ["seance sync: --dir is not a folder"] });
  });
});

// Task 13: the decision log check (seance-sync 9.1-9.7). Named I13-I15 in the spec; the earlier I13-I18 tests keep their labels.
describe.skipIf(!GIT_AVAILABLE)("seance sync decision log check (Task 13)", { timeout: 60_000 }, () => {
  const WARNING = "seance sync: no new entry in DECISIONS.md since the last sync; the agent should add one after each task";
  const MISSING = "seance sync: DECISIONS.md not found; run seance init to create it";
  const SKIPPED = "seance sync: DECISIONS.md skipped (not a regular UTF-8 file under 256 KB)";
  const entry = (task: number): string => `## 2026-11-30 Task ${task}: t${task}\n- Built: a\n- Stuck: none\n- Options: x; y\n- Chose: x\n- Why: because\n- Open questions: none\n`;
  const INDEX_V3 = `${INDEX_V2}export const THREE = 3;\n`;
  const INDEX_V4 = `${INDEX_V3}export const FOUR = 4;\n`;

  it("I13: no line for the first record, a warning when a later sync has no new entry, none again after an appended entry", async () => {
    const dir = await makeRepo();
    await write(dir, "DECISIONS.md", `# DECISIONS.md\n\n${entry(1)}`);
    await editBoth(dir);
    const first = await sync(dir);
    expect(first.code).toBe(0);
    expect(first.lines).not.toContain(WARNING);
    expect(first.lines.some((line) => line.includes("DECISIONS.md"))).toBe(false);
    expect((await readState(dir)).decisionLog).toMatchObject({ count: 1 });

    await write(dir, "src/index.ts", INDEX_V3);
    const second = await sync(dir);
    expect(second.code).toBe(0);
    expect(second.lines.at(-1)).toBe(WARNING); // the decision line comes last
    expect(second.lines.filter((line) => line.includes("DECISIONS.md"))).toEqual([WARNING]);
    expect(await read(dir, "PROJECT.md")).toContain("`src/index.ts`");
    expect((await readState(dir)).decisionLog).toMatchObject({ count: 1 });

    await write(dir, "src/index.ts", INDEX_V4);
    await appendFile(join(dir, "DECISIONS.md"), `\n${entry(2)}`);
    const third = await sync(dir);
    expect(third.code).toBe(0);
    expect(third.lines.some((line) => line.includes("DECISIONS.md") && line.includes("no new entry"))).toBe(false);
    expect((await readState(dir)).decisionLog).toMatchObject({ count: 2 });
  });
  it("I13: a sync with no new changes prints only the usual line and never checks", async () => {
    const dir = await makeRepo();
    await write(dir, "DECISIONS.md", entry(1));
    await editBoth(dir);
    await sync(dir);
    expect(await sync(dir)).toEqual({ code: 0, lines: ["seance sync: no new changes since the last sync"] });
  });
  it("I14: a missing DECISIONS.md prints the hint and records count 0; a Latin-1 one prints the skipped line and keeps the stored record", async () => {
    const dir = await makeRepo();
    await editBoth(dir);
    const first = await sync(dir);
    expect(first.code).toBe(0);
    expect(first.lines.at(-1)).toBe(MISSING);
    expect((await readState(dir)).decisionLog).toEqual({ count: 0, latestKey: null });

    await write(dir, "DECISIONS.md", entry(1));
    await write(dir, "src/index.ts", INDEX_V3);
    await sync(dir);
    const stored = (await readState(dir)).decisionLog;
    expect(stored).toMatchObject({ count: 1 });

    await writeFile(join(dir, "DECISIONS.md"), Buffer.from("# D\xE9cisions\n", "latin1"));
    await write(dir, "src/index.ts", INDEX_V4);
    const third = await sync(dir);
    expect(third.code).toBe(0);
    expect(third.lines.at(-1)).toBe(SKIPPED);
    expect((await readState(dir)).decisionLog).toEqual(stored);
  });
  it("I14: a DECISIONS.md over 256 KB or a folder named DECISIONS.md prints the skipped line", async () => {
    const dir = await makeRepo();
    await write(dir, "DECISIONS.md", "x".repeat(262_145));
    await editBoth(dir);
    expect((await sync(dir)).lines.at(-1)).toBe(SKIPPED);
    const other = await makeRepo();
    await mkdir(join(other, "DECISIONS.md"));
    await write(other, "DECISIONS.md/note.txt", "x");
    await editBoth(other);
    expect((await sync(other)).lines.at(-1)).toBe(SKIPPED);
  });
  it("I15: the baseline sync on a clean tree records decisionLog and prints only the baseline line", async () => {
    const dir = await makeRepo();
    await write(dir, "DECISIONS.md", entry(1));
    await git(dir, "add", "DECISIONS.md");
    await git(dir, "commit", "-q", "-m", "decisions");
    const first = await sync(dir);
    expect(first).toEqual({ code: 0, lines: ["seance sync: no changes yet; baseline recorded for the next sync"] });
    expect((await readState(dir)).decisionLog).toMatchObject({ count: 1 });
  });
  it("I15: the baseline with a missing DECISIONS.md records count 0 and prints no hint", async () => {
    const dir = await makeRepo();
    const first = await sync(dir);
    expect(first.lines).toEqual(["seance sync: no changes yet; baseline recorded for the next sync"]);
    expect((await readState(dir)).decisionLog).toEqual({ count: 0, latestKey: null });
  });
  it("I15: --dry-run prints the warning before the dry run line and writes nothing", async () => {
    const dir = await makeRepo();
    await write(dir, "DECISIONS.md", entry(1));
    await editBoth(dir);
    await sync(dir);
    await write(dir, "src/index.ts", INDEX_V3);
    const project = await read(dir, "PROJECT.md");
    const state = await read(dir, ".seance/state.json");
    const dry = await sync(dir, { dryRun: true });
    expect(dry.code).toBe(0);
    expect(dry.lines.at(-2)).toBe(WARNING);
    expect(dry.lines.at(-1)).toMatch(/^seance sync: dry run, \d+ quiz questions, nothing written$/);
    expect(await read(dir, "PROJECT.md")).toBe(project);
    expect(await read(dir, ".seance/state.json")).toBe(state);
  });
  it("an invalid state file skips the check entirely", async () => {
    const dir = await makeRepo();
    await write(dir, ".seance/state.json", "{ nope");
    await editBoth(dir);
    const result = await sync(dir);
    expect(result.lines.some((line) => line.includes("DECISIONS.md"))).toBe(false);
  });
  it("keeps the exit code and the line limit: at most 6 lines with a decision line", async () => {
    const dir = await makeRepo();
    await editBoth(dir);
    const result = await sync(dir);
    expect(result.code).toBe(0);
    expect(result.lines.length).toBeLessThanOrEqual(6);
  });
});
