// Tests for `seance init` against real temporary folders (under the OS temp dir) and a scripted prompter.
// No test needs a terminal, the network or the real home folder.
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AUTO_START, DECISIONS_TEMPLATE, RULES_START } from "@seance/core";
import { REAL_WRITE_OPS, type WriteOps } from "../init-fs.js";
import { PromptCancelled, type Prompter } from "../prompter.js";
import { runInit, type InitDeps, type InitOptions } from "./init.js";

const CANCEL = Symbol("cancel");
type Reply = string | typeof CANCEL;
type Script = Record<string, Reply | Reply[]>;

/** Answers prompts from a script keyed by prompt id. A prompt that is not in the script fails the test. */
function scriptedPrompter(script: Script): Prompter & { calls: string[]; defaults: Record<string, string | undefined> } {
  const queues = new Map<string, Reply[]>(Object.entries(script).map(([id, reply]) => [id, Array.isArray(reply) ? [...reply] : [reply]]));
  const calls: string[] = [];
  const defaults: Record<string, string | undefined> = {};
  const answer = (id: string, def: string | undefined): string => {
    calls.push(id);
    defaults[id] = def;
    const reply = queues.get(id)?.shift();
    if (reply === undefined) throw new Error(`unexpected prompt: ${id}`);
    if (reply === CANCEL) throw new PromptCancelled();
    return reply;
  };
  return {
    calls,
    defaults,
    text: async (q) => answer(q.id, q.default),
    select: async <T extends string>(q: { id: string; default?: T }) => answer(q.id, q.default) as T,
  };
}

const NO_PROMPTS: Prompter = scriptedPrompter({});

const FULL: Script = {
  projectName: "Demo App",
  description: "A todo list for my class",
  audience: "Just me, a learning project",
  language: "TypeScript",
  framework: "React",
  packageManager: "npm",
  testRunner: "vitest",
  experience: "beginner",
  outOfScope: "No accounts",
  conventions: "Use tabs",
  gate: "strict",
};

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "seance-init-test-"));
  dirs.push(dir);
  return dir;
}

async function run(dir: string, options: InitOptions = {}, script: Script = FULL, isTTY = true, extra: Partial<InitDeps> = {}) {
  const lines: string[] = [];
  const prompter = scriptedPrompter(script);
  const code = await runInit({ dir, ...options }, { cwd: dir, prompter, isTTY, out: (line) => lines.push(line), version: "0.0.0-test", ...extra });
  return { code, lines, text: lines.join("\n"), prompter };
}

/** A `--yes` run: no prompt may be called. */
function runYes(dir: string, options: InitOptions = {}) {
  return run(dir, { yes: true, ...options }, {}, false);
}

/** An fs seam whose writeFile creates the temporary file and then fails with ENOSPC, for the path that contains `needle`. */
function failingWriteFile(needle: string): Partial<WriteOps> {
  return {
    writeFile: async (path, content) => {
      await REAL_WRITE_OPS.writeFile(path, content);
      if (path.includes(needle)) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    },
  };
}

/** A junction on Windows, a directory symlink elsewhere. Returns false when the OS refuses (then the test is skipped). */
async function makeLink(target: string, path: string): Promise<boolean> {
  try {
    await symlink(target, path, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

/** Every file under `dir` as { path (POSIX), content }, sorted by path. */
async function readTree(dir: string, prefix = ""): Promise<{ path: string; content: string }[]> {
  const found: { path: string; content: string }[] = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await readTree(dir, rel)));
    else found.push({ path: rel, content: await readFile(join(dir, rel), "utf8") });
  }
  return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The action label of a path in the printed list, for example "unchanged". */
function labelOf(lines: string[], path: string): string | undefined {
  const line = lines.find((candidate) => candidate.endsWith(` ${path}`) && candidate.startsWith("  "));
  return line?.trim().slice(0, line.trim().length - path.length).trim();
}

async function readJson(dir: string, path: string): Promise<any> {
  return JSON.parse(await readFile(join(dir, path), "utf8"));
}

describe("runInit: a fresh folder", () => {
  it("writes the 12 files and prints the summary", async () => {
    const dir = await makeDir();
    const { code, text } = await run(dir);
    expect(code).toBe(0);
    const tree = await readTree(dir);
    expect(tree).toHaveLength(12);
    expect(tree).toMatchSnapshot();
    expect(text).toContain("Checklist 100%");
    expect(text).toContain("Commit `.kiro/`");
    expect(text).toContain("npm install --save-dev seance-cli");
    expect(text).toContain(`For the tutor's tools, install the Seance power or add "seance mcp" to .kiro/settings/mcp.json.`);
    // Changed Dec 2 after manual test.
    expect(text).toContain("pick `seance-tutor` in the agent selector first, then ask for a quiz: as a sub-agent it cannot continue a conversation.");
  });

  it("reports unchanged for every file on a second run and leaves every byte as it was", async () => {
    const dir = await makeDir();
    await run(dir);
    const before = await readTree(dir);
    const second = await run(dir);
    expect(second.code).toBe(0);
    const fileLines = second.lines.filter((line) => line.startsWith("  ") && !line.startsWith("  Commit") && !line.startsWith("  The sync") && !line.startsWith("  For the tutor") && !line.startsWith("  To get a quiz"));
    expect(fileLines).toHaveLength(12);
    for (const line of fileLines) expect(line.trim().startsWith("unchanged")).toBe(true);
    expect(await readTree(dir)).toEqual(before);
  });

  it("offers the stored answers as defaults on a second run", async () => {
    const dir = await makeDir();
    await run(dir);
    const second = await run(dir);
    expect(second.prompter.defaults["audience"]).toBe("Just me, a learning project");
    expect(second.prompter.defaults["language"]).toBe("TypeScript");
    expect(second.prompter.defaults["gate"]).toBe("strict");
  });

  it("reuses the stored answers with --yes and asks nothing", async () => {
    const dir = await makeDir();
    await run(dir);
    const before = await readTree(dir);
    const lines: string[] = [];
    const code = await runInit({ dir, yes: true }, { cwd: dir, prompter: NO_PROMPTS, isTTY: false, out: (l) => lines.push(l), version: "0.0.0-test" });
    expect(code).toBe(0);
    expect(await readTree(dir)).toEqual(before);
  });

  it("stores the CLI version as createdWith and the settings in config.json", async () => {
    const dir = await makeDir();
    await run(dir, { gate: "soft", targets: "kiro" });
    const config = await readJson(dir, ".seance/config.json");
    expect(config.createdWith).toBe("0.0.0-test");
    expect(config.gate).toEqual({ mode: "soft", passMark: 0.7 });
    expect(config.targets).toEqual(["kiro"]);
    expect((await readTree(dir)).some((file) => file.path === "AGENTS.md")).toBe(false);
  });
});

describe("runInit: re-run safety", () => {
  it("skips an edited file, updates the others and keeps text outside the AGENTS.md block", async () => {
    const dir = await makeDir();
    await run(dir);
    const security = join(dir, ".kiro/steering/seance-security.md");
    await writeFile(security, (await readFile(security, "utf8")) + "\n- my own rule\n");
    const editedBytes = await readFile(security);
    const agents = join(dir, "AGENTS.md");
    await writeFile(agents, (await readFile(agents, "utf8")) + "\n## Mine\n- keep this\n");

    const second = await run(dir, {}, { ...FULL, audience: "Classmates or a bootcamp cohort" });
    expect(second.code).toBe(0);
    expect(await readFile(security)).toEqual(editedBytes);
    expect(labelOf(second.lines, ".kiro/steering/seance-security.md")).toBe("skipped (edited)");
    expect(labelOf(second.lines, ".kiro/steering/seance-project.md")).toBe("updated");
    expect(labelOf(second.lines, "AGENTS.md")).toBe("updated");
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toContain("Classmates or a bootcamp cohort");
    const agentsText = await readFile(agents, "utf8");
    expect(agentsText).toContain("Classmates or a bootcamp cohort");
    expect(agentsText).toContain("## Mine\n- keep this\n");
    expect(second.text).toContain("Delete a skipped file and re-run");
  });

  it("appends the rules block to an existing AGENTS.md and then leaves it alone", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "AGENTS.md"), "# House rules\n- tabs\n");
    const first = await run(dir);
    expect(labelOf(first.lines, "AGENTS.md")).toBe("appended rules");
    const text = await readFile(join(dir, "AGENTS.md"), "utf8");
    expect(text.startsWith("# House rules\n- tabs\n")).toBe(true);
    expect(text.split(RULES_START)).toHaveLength(2);
    const second = await run(dir);
    expect(labelOf(second.lines, "AGENTS.md")).toBe("unchanged");
    expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toBe(text);
  });

  it("appends the auto markers to a PROJECT.md without markers", async () => {
    const dir = await makeDir();
    const original = "# My project\n\nSome notes.\n";
    await writeFile(join(dir, "PROJECT.md"), original);
    const { lines } = await run(dir);
    expect(labelOf(lines, "PROJECT.md")).toBe("appended markers");
    const text = await readFile(join(dir, "PROJECT.md"), "utf8");
    expect(text.startsWith(original)).toBe(true);
    expect(text).toContain(AUTO_START);
  });

  it("leaves a PROJECT.md with a broken marker pair alone and warns", async () => {
    const dir = await makeDir();
    const broken = `# P\n${AUTO_START}\nno end marker\n`;
    await writeFile(join(dir, "PROJECT.md"), broken);
    const { lines, text } = await run(dir);
    expect(labelOf(lines, "PROJECT.md")).toBe("skipped (broken markers)");
    expect(text).toContain("PROJECT.md has a broken seance:auto section; fix the markers by hand");
    expect(await readFile(join(dir, "PROJECT.md"), "utf8")).toBe(broken);
  });

  it("does not touch a Seance file that exists without a manifest", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".kiro/steering"), { recursive: true });
    await writeFile(join(dir, ".kiro/steering/seance-project.md"), "my own file\n");
    const { lines } = await run(dir);
    expect(labelOf(lines, ".kiro/steering/seance-project.md")).toBe("skipped (not Seance's)");
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toBe("my own file\n");
    const manifest = await readJson(dir, ".seance/manifest.json");
    expect(manifest.records[".kiro/steering/seance-project.md"]).toBeUndefined();
  });

  it("warns about an invalid manifest and skips every existing managed file", async () => {
    const dir = await makeDir();
    await run(dir);
    await writeFile(join(dir, ".seance/manifest.json"), "{");
    const before = await readTree(dir);
    const { code, lines, text } = await run(dir);
    expect(code).toBe(0);
    expect(text).toContain("warning: .seance/manifest.json is invalid");
    expect(labelOf(lines, ".kiro/steering/seance-security.md")).toBe("skipped (not Seance's)");
    expect(labelOf(lines, "AGENTS.md")).toBe("skipped (not Seance's)");
    expect(labelOf(lines, ".seance/manifest.json")).toBe("updated");
    const after = await readTree(dir);
    const changed = after.filter((file, index) => file.content !== before[index]?.content).map((file) => file.path);
    expect(changed).toEqual([".seance/manifest.json"]);
    expect(await readJson(dir, ".seance/manifest.json")).toEqual({ schemaVersion: 1, records: {} });
  });
});

describe("runInit: --yes, flags and questions", () => {
  it("asks nothing with --yes and reports what it could not decide", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    await writeFile(join(dir, "package-lock.json"), "{}");
    const lines: string[] = [];
    const code = await runInit({ dir, yes: true }, { cwd: dir, prompter: NO_PROMPTS, isTTY: false, out: (l) => lines.push(l), version: "0.0.0-test" });
    expect(code).toBe(0);
    const text = lines.join("\n");
    expect(text).toContain("Checklist 45% (undecided: description, audience, framework, testRunner)");
    expect(lines).toContain('detected: name "demo", language JavaScript, package manager npm');
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toContain("Not decided yet");
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.projectName).toEqual({ value: "demo", source: "detected" });
    expect(config.answers.language).toEqual({ value: "JavaScript", source: "detected" });
    expect(config.answers.experience).toEqual({ value: "beginner", source: "default" });
  });

  it("does not ask a question that a flag answers", async () => {
    const dir = await makeDir();
    const { audience: _skipped, ...withoutAudience } = FULL as Record<string, Reply>;
    const { code } = await run(dir, { audience: "My classmates", language: "typescript" }, { ...withoutAudience, language: CANCEL });
    expect(code).toBe(0);
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.audience).toEqual({ value: "My classmates", source: "user" });
    expect(config.answers.language).toEqual({ value: "TypeScript", source: "user" });
  });

  it("shows suggestions on '?', and asks a missing required item once more", async () => {
    const dir = await makeDir();
    const script: Script = {
      ...FULL,
      description: ["?", "Second try"],
      audience: "?",
      "audience-suggestions": "1",
      language: "__suggest__",
      "language-suggestions": "0",
    };
    const { code, text } = await run(dir, {}, script);
    expect(code).toBe(0);
    expect(text).toContain("Checklist 88%: missing description");
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.audience).toEqual({ value: "Classmates or a bootcamp cohort", source: "suggested" });
    expect(config.answers.language).toEqual({ value: "TypeScript", source: "suggested" });
    expect(config.answers.description).toEqual({ value: "Second try", source: "user" });
  });

  it("continues with the item undecided after the second round", async () => {
    const dir = await makeDir();
    const { code } = await run(dir, {}, { ...FULL, description: ["?", "?"] });
    expect(code).toBe(0);
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.description).toEqual({ value: "", source: "undecided" });
  });

  it("cleans typed text before it reaches the files", async () => {
    const dir = await makeDir();
    await run(dir, {}, { ...FULL, description: "A <!-- sneaky --> app\n# Heading" });
    const text = await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8");
    expect(text).not.toContain("<!--");
    expect(text.split("\n").filter((line) => line.startsWith("# "))).toHaveLength(1);
  });
});

describe("runInit: errors and options", () => {
  it("exits 1 without a terminal and without --yes, and writes nothing", async () => {
    const dir = await makeDir();
    const { code, text } = await run(dir, {}, {}, false);
    expect(code).toBe(1);
    expect(text).toBe("seance init needs a terminal; run it with --yes to use defaults");
    expect(await readdir(dir)).toEqual([]);
  });

  it("writes nothing on --dry-run and prints the plan", async () => {
    const dir = await makeDir();
    const { code, lines } = await run(dir, { dryRun: true });
    expect(code).toBe(0);
    expect(await readdir(dir)).toEqual([]);
    expect(labelOf(lines, ".kiro/steering/seance-project.md")).toBe("created");
    expect(labelOf(lines, ".seance/manifest.json")).toBe("created");
  });

  it("exits 1 on an invalid .seance/config.json and writes nothing else", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".seance"));
    await writeFile(join(dir, ".seance/config.json"), "{");
    const { code, text } = await run(dir);
    expect(code).toBe(1);
    expect(text).toBe(".seance/config.json is invalid: not valid JSON; fix or delete it");
    expect((await readTree(dir)).map((file) => file.path)).toEqual([".seance/config.json"]);
  });

  it("names the path of the first problem of a config that fails the schema", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".seance"));
    await writeFile(join(dir, ".seance/config.json"), JSON.stringify({ schemaVersion: 1, answers: {}, targets: ["kiro"], gate: { mode: "maybe" }, createdWith: "x" }));
    const { code, text } = await run(dir);
    expect(code).toBe(1);
    expect(text).toBe(".seance/config.json is invalid: gate.mode; fix or delete it");
  });

  it("keeps keys it does not know when it rewrites a valid config", async () => {
    const dir = await makeDir();
    await run(dir);
    const config = await readJson(dir, ".seance/config.json");
    config.myKey = { keep: true };
    config.gate.passMark = 0.5;
    config.dependencyGuard.allow = ["zod"];
    await writeFile(join(dir, ".seance/config.json"), JSON.stringify(config, null, 2) + "\n");
    await run(dir);
    const after = await readJson(dir, ".seance/config.json");
    expect(after.myKey).toEqual({ keep: true });
    expect(after.gate.passMark).toBe(0.5);
    expect(after.dependencyGuard.allow).toEqual(["zod"]);
  });

  it("exits 130 and writes nothing when the user cancels at question 3", async () => {
    const dir = await makeDir();
    const { code, text, prompter } = await run(dir, {}, { ...FULL, audience: CANCEL });
    expect(code).toBe(130);
    expect(text).toBe("init cancelled, nothing written");
    expect(prompter.calls).toEqual(["projectName", "description", "audience"]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("exits 1 for a bad --gate, --targets, --language or --dir, and writes nothing", async () => {
    const dir = await makeDir();
    const gate = await run(dir, { gate: "maybe" });
    expect(gate.code).toBe(1);
    expect(gate.text).toContain("--gate");
    const targets = await run(dir, { targets: "kiro,foo" });
    expect(targets.code).toBe(1);
    expect(targets.text).toContain("--targets");
    const empty = await run(dir, { targets: "" });
    expect(empty.code).toBe(1);
    const language = await run(dir, { language: "Rust" });
    expect(language.code).toBe(1);
    expect(language.text).toBe("--language must be one of: TypeScript, JavaScript");
    const missing = await run(join(dir, "nope"));
    expect(missing.code).toBe(1);
    expect(missing.text).toContain("--dir");
    expect(await readdir(dir)).toEqual([]);
  });

  it("treats a 2 MB package.json as absent", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "big", padding: "x".repeat(2_000_000) }));
    const lines: string[] = [];
    const code = await runInit({ dir, yes: true }, { cwd: dir, prompter: NO_PROMPTS, isTTY: false, out: (l) => lines.push(l), version: "0.0.0-test" });
    expect(code).toBe(0);
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.projectName.value).toBe(basename(dir));
    expect(config.answers.language).toEqual({ value: "", source: "undecided" });
  });

  it("stops at a write failure at the writeFile step, names the path, saves a manifest and leaves no temporary file", async () => {
    const dir = await makeDir();
    const { code, text } = await run(dir, {}, FULL, true, { fs: failingWriteFile("seance-tutor.json") });
    expect(code).toBe(1);
    expect(text).toContain("could not write .kiro/agents/seance-tutor.json: ENOSPC");
    const manifest = await readJson(dir, ".seance/manifest.json");
    expect(Object.keys(manifest.records)).toEqual([
      ".kiro/hooks/seance-dependency-guard.json",
      ".kiro/hooks/seance-sync.json",
      ".kiro/seance/dependency-guard.mjs",
      ".kiro/steering/seance-learning.md",
      ".kiro/steering/seance-project.md",
      ".kiro/steering/seance-security.md",
    ]);
    // Nothing after the failed file was written, and the temporary file that the failing writeFile did create is gone.
    const paths = (await readTree(dir)).map((file) => file.path);
    expect(paths).not.toContain("AGENTS.md");
    expect(paths.some((path) => path.includes("seance-tmp"))).toBe(false);
  });

  it("starts no child process", async () => {
    for (const name of ["./init.ts", "../init-fs.ts", "../init-questions.ts"]) {
      const source = await readFile(new URL(name, import.meta.url), "utf8");
      expect(source, name).not.toMatch(/child_process|execa|spawn\(/);
    }
  });
});

describe("runInit: files that are not UTF-8 (B1)", () => {
  const latin1 = (text: string): Buffer => Buffer.from(text, "latin1");

  it("leaves a Latin-1 AGENTS.md and PROJECT.md byte-identical and reports them as not Seance's", async () => {
    const dir = await makeDir();
    const agents = latin1("# Caf\xE9\n");
    const project = latin1("# Caf\xE9 project\n");
    await writeFile(join(dir, "AGENTS.md"), agents);
    await writeFile(join(dir, "PROJECT.md"), project);
    const { code, lines } = await run(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, "AGENTS.md")).toBe("skipped (not Seance's)");
    expect(labelOf(lines, "PROJECT.md")).toBe("skipped (not Seance's)");
    expect(await readFile(join(dir, "AGENTS.md"))).toEqual(agents);
    expect(await readFile(join(dir, "PROJECT.md"))).toEqual(project);
    expect((await readJson(dir, ".seance/manifest.json")).records["AGENTS.md#rules"]).toBeUndefined();
  });

  it("keeps a UTF-8 BOM when it appends to a file that has one", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "AGENTS.md"), "\uFEFF# House rules\n");
    await run(dir);
    const bytes = await readFile(join(dir, "AGENTS.md"));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString("utf8").startsWith("# House rules\n")).toBe(true);
  });

  it("treats a Latin-1 config as invalid, and exits 1 without writing", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".seance"));
    await writeFile(join(dir, ".seance/config.json"), latin1('{"x":"caf\xE9"}'));
    const { code, text } = await run(dir);
    expect(code).toBe(1);
    expect(text).toBe(".seance/config.json is invalid: not valid UTF-8; fix or delete it");
    expect((await readTree(dir)).map((file) => file.path)).toEqual([".seance/config.json"]);
  });

  it("warns about a Latin-1 manifest, skips every managed file and leaves the manifest as it is", async () => {
    const dir = await makeDir();
    await run(dir);
    const manifest = latin1('{"schemaVersion":1,"records":{},"note":"caf\xE9"}');
    await writeFile(join(dir, ".seance/manifest.json"), manifest);
    const second = await run(dir);
    expect(second.code).toBe(0);
    expect(second.text).toContain("warning: .seance/manifest.json is not a regular UTF-8 file");
    expect(labelOf(second.lines, ".kiro/steering/seance-security.md")).toBe("skipped (not Seance's)");
    expect(labelOf(second.lines, ".seance/manifest.json")).toBe("skipped (not Seance's)");
    expect(await readFile(join(dir, ".seance/manifest.json"))).toEqual(manifest);
  });

  it("treats a Latin-1 package.json as absent", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "package.json"), latin1('{"name":"caf\xE9"}'));
    const { code } = await runYes(dir);
    expect(code).toBe(0);
    const config = await readJson(dir, ".seance/config.json");
    expect(config.answers.projectName.value).toBe(basename(dir));
    expect(config.answers.language).toEqual({ value: "", source: "undecided" });
  });
});

describe("runInit: symlinks and non-folders in parent paths (S1)", () => {
  it("skips every Kiro file when .kiro is a symlink or junction, and writes nothing outside the target", async (ctx) => {
    const dir = await makeDir();
    const outside = await makeDir();
    if (!(await makeLink(outside, join(dir, ".kiro")))) ctx.skip("the OS refused to create a symlink or junction");
    const { code, lines } = await run(dir);
    expect(code).toBe(0);
    for (const path of [
      ".kiro/steering/seance-project.md",
      ".kiro/steering/seance-security.md",
      ".kiro/steering/seance-learning.md",
      ".kiro/hooks/seance-sync.json",
      ".kiro/hooks/seance-dependency-guard.json",
      ".kiro/seance/dependency-guard.mjs",
      ".kiro/agents/seance-tutor.json",
    ]) {
      expect(labelOf(lines, path), path).toBe("skipped (not Seance's)");
    }
    expect(await readdir(outside)).toEqual([]);
    expect(labelOf(lines, "AGENTS.md")).toBe("created");
    const manifest = await readJson(dir, ".seance/manifest.json");
    expect(Object.keys(manifest.records)).toEqual(["AGENTS.md#rules"]);
  });

  it("stops with exit 1 when .seance is a symlink, and writes nothing outside the target", async (ctx) => {
    const dir = await makeDir();
    const outside = await makeDir();
    if (!(await makeLink(outside, join(dir, ".seance")))) ctx.skip("the OS refused to create a symlink or junction");
    const { code, text } = await run(dir);
    expect(code).toBe(1);
    expect(text).toBe(".seance/config.json is invalid: a parent folder is a symlink or not a folder; fix or delete it");
    expect(await readdir(outside)).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual([".seance"]);
  });

  it("works when the target root itself is a symlink or junction to a real folder (open question 42)", async (ctx) => {
    const real = await makeDir();
    const holder = await makeDir();
    const link = join(holder, "linked-root");
    if (!(await makeLink(real, link))) ctx.skip("the OS refused to create a symlink or junction");
    const first = await run(link);
    expect(first.code).toBe(0);
    // The files are in the real folder, and the folder that holds the link got nothing next to it.
    const tree = await readTree(real);
    expect(tree).toHaveLength(12);
    expect(await readdir(holder)).toEqual(["linked-root"]);
    for (const path of tree.map((file) => file.path)) expect(labelOf(first.lines, path), path).toBe("created");
    const second = await run(link);
    expect(second.code).toBe(0);
    for (const path of tree.map((file) => file.path)) expect(labelOf(second.lines, path), path).toBe("unchanged");
    expect(await readTree(real)).toEqual(tree);
  });

  it("skips the tutor agent when .kiro/agents is a regular file, and writes the other Kiro files", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".kiro"));
    await writeFile(join(dir, ".kiro/agents"), "I am a file, not a folder");
    const { code, lines } = await run(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, ".kiro/agents/seance-tutor.json")).toBe("skipped (not Seance's)");
    expect(labelOf(lines, ".kiro/steering/seance-project.md")).toBe("created");
    expect(await readFile(join(dir, ".kiro/agents"), "utf8")).toBe("I am a file, not a folder");
  });
});

describe("runInit: folders where files should be (N2)", () => {
  it("skips AGENTS.md and PROJECT.md when they are folders", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, "AGENTS.md"));
    await mkdir(join(dir, "PROJECT.md"));
    const { code, lines } = await run(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, "AGENTS.md")).toBe("skipped (not Seance's)");
    expect(labelOf(lines, "PROJECT.md")).toBe("skipped (not Seance's)");
    expect((await readdir(join(dir, "AGENTS.md"))).length).toBe(0);
  });

  it("does not write a manifest over a manifest path that is a folder (normal run)", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".seance/manifest.json"), { recursive: true });
    const { code, text, lines } = await run(dir);
    expect(code).toBe(0);
    expect(text).toContain("warning: .seance/manifest.json is not a regular UTF-8 file");
    expect(labelOf(lines, ".seance/manifest.json")).toBe("skipped (not Seance's)");
    expect(await readdir(join(dir, ".seance/manifest.json"))).toEqual([]);
  });

  it("does not write a partial manifest over a manifest path that is a folder (after a write error)", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, ".seance/manifest.json"), { recursive: true });
    const { code, text } = await run(dir, {}, FULL, true, { fs: failingWriteFile("seance-learning.md") });
    expect(code).toBe(1);
    expect(text).toContain("could not write .kiro/steering/seance-learning.md: ENOSPC");
    expect(text).not.toContain("could not write .seance/manifest.json");
    expect(await readdir(join(dir, ".seance/manifest.json"))).toEqual([]);
  });
});

describe("runInit: CRLF files (6.9)", () => {
  it("appends the rules block and the auto markers with CRLF line endings", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "AGENTS.md"), "# House rules\r\n- tabs\r\n");
    await writeFile(join(dir, "PROJECT.md"), "# Mine\r\n\r\nNotes.\r\n");
    const { code, lines } = await run(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, "AGENTS.md")).toBe("appended rules");
    expect(labelOf(lines, "PROJECT.md")).toBe("appended markers");
    for (const [name, start] of [["AGENTS.md", RULES_START], ["PROJECT.md", AUTO_START]] as const) {
      const text = await readFile(join(dir, name), "utf8");
      expect(text, name).toContain(start);
      expect(text.replace(/\r\n/g, ""), name).not.toContain("\n");
    }
  });
});

describe("runInit: write safety (S4, N5, N6)", () => {
  it("puts the earlier manifest record back when an update fails, so the file is not later seen as edited", async () => {
    const dir = await makeDir();
    await run(dir);
    const before = await readJson(dir, ".seance/manifest.json");
    const projectBefore = await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8");
    const changed = { ...FULL, audience: "Classmates or a bootcamp cohort" };
    const failed = await run(dir, {}, changed, true, { fs: failingWriteFile("seance-project.md") });
    expect(failed.code).toBe(1);
    expect(failed.text).toContain("could not write .kiro/steering/seance-project.md: ENOSPC");
    const after = await readJson(dir, ".seance/manifest.json");
    expect(after.records[".kiro/steering/seance-project.md"]).toEqual(before.records[".kiro/steering/seance-project.md"]);
    expect(after.records["AGENTS.md#rules"]).toEqual(before.records["AGENTS.md#rules"]);
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toBe(projectBefore);
    expect((await readTree(dir)).some((file) => file.path.includes("seance-tmp"))).toBe(false);
    // The next run, without the failure, updates the file instead of skipping it as edited.
    const next = await run(dir, {}, changed);
    expect(labelOf(next.lines, ".kiro/steering/seance-project.md")).toBe("updated");
  });

  it("skips a create when the target appears between reading and writing, and keeps the other file", async () => {
    const dir = await makeDir();
    const target = join(dir, ".kiro/steering/seance-security.md");
    const racing: Partial<WriteOps> = {
      writeFile: async (path, content) => {
        await REAL_WRITE_OPS.writeFile(path, content);
        if (path.includes("seance-security.md")) await writeFile(target, "someone else was faster\n");
      },
    };
    const { code, lines } = await run(dir, {}, FULL, true, { fs: racing });
    expect(code).toBe(0);
    expect(labelOf(lines, ".kiro/steering/seance-security.md")).toBe("skipped (changed during init)");
    expect(await readFile(target, "utf8")).toBe("someone else was faster\n");
    expect((await readJson(dir, ".seance/manifest.json")).records[".kiro/steering/seance-security.md"]).toBeUndefined();
    expect((await readTree(dir)).some((file) => file.path.includes("seance-tmp"))).toBe(false);
  });

  it("skips an update when the file was edited between reading and writing, and keeps the earlier record", async () => {
    const dir = await makeDir();
    await run(dir);
    const before = await readJson(dir, ".seance/manifest.json");
    const target = join(dir, ".kiro/steering/seance-project.md");
    let edited = "";
    const racing: Partial<WriteOps> = {
      writeFile: async (path, content) => {
        await REAL_WRITE_OPS.writeFile(path, content);
        if (path.includes("seance-project.md")) {
          edited = (await readFile(target, "utf8")) + "\n- typed during init\n";
          await writeFile(target, edited);
        }
      },
    };
    const { code, lines } = await run(dir, {}, { ...FULL, audience: "Classmates or a bootcamp cohort" }, true, { fs: racing });
    expect(code).toBe(0);
    expect(labelOf(lines, ".kiro/steering/seance-project.md")).toBe("skipped (changed during init)");
    expect(await readFile(target, "utf8")).toBe(edited);
    const after = await readJson(dir, ".seance/manifest.json");
    expect(after.records[".kiro/steering/seance-project.md"]).toEqual(before.records[".kiro/steering/seance-project.md"]);
    expect(labelOf((await run(dir, {}, { ...FULL, audience: "Classmates or a bootcamp cohort" })).lines, ".kiro/steering/seance-project.md")).toBe("skipped (edited)");
  });
});

describe("runInit: --yes and the description (S5)", () => {
  const DESCRIPTION = "ZZ-detected-description-ZZ";

  async function withDescription(): Promise<string> {
    const dir = await makeDir();
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "demo", description: DESCRIPTION }));
    await writeFile(join(dir, "package-lock.json"), "{}");
    return dir;
  }

  it("never takes the description from package.json: not in a generated file, undecided, 45 %", async () => {
    const dir = await withDescription();
    const { code, lines, text } = await runYes(dir);
    expect(code).toBe(0);
    for (const file of await readTree(dir)) {
      if (file.path === "package.json") continue;
      expect(file.content, file.path).not.toContain(DESCRIPTION);
    }
    expect(await readJson(dir, ".seance/config.json")).toMatchObject({ answers: { description: { value: "", source: "undecided" } } });
    expect(text).toContain("Checklist 45% (undecided: description, audience, framework, testRunner)");
    expect(lines).toContain(
      `detected: name "demo", description "${DESCRIPTION}" (not used with --yes; pass --description to use it), language JavaScript, package manager npm`,
    );
    expect(text).toContain("The description was not taken from package.json with --yes.");
  });

  it("uses --description when it is given: 5 of 8 required items, 56 %", async () => {
    const dir = await withDescription();
    const { lines, text } = await runYes(dir, { description: "My own sentence" });
    expect(text).toContain("Checklist 56% (undecided: audience, framework, testRunner)");
    expect(lines.find((line) => line.startsWith("detected:"))).toContain("(not used: --description was given)");
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toContain("My own sentence");
  });

  it("says the stored description is used when .seance/config.json has one (not that --yes ignores it)", async () => {
    const dir = await withDescription();
    await run(dir, {}, { ...FULL, description: "My stored sentence" }); // an interactive run stores it
    const { lines } = await runYes(dir);
    const detectedLine = lines.find((line) => line.startsWith("detected:")) ?? "";
    expect(detectedLine).toContain(`description "${DESCRIPTION}" (not used: the description stored in .seance/config.json is used)`);
    expect(detectedLine).not.toContain("not used with --yes");
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toContain("My stored sentence");
  });

  it("gives --description priority over a stored one in the note", async () => {
    const dir = await withDescription();
    await run(dir, {}, { ...FULL, description: "My stored sentence" });
    const { lines } = await runYes(dir, { description: "From the flag" });
    expect(lines.find((line) => line.startsWith("detected:"))).toContain("(not used: --description was given)");
  });

  it("still says `not used with --yes` when the stored description is undecided", async () => {
    const dir = await withDescription();
    await run(dir, {}, { ...FULL, description: ["?", "?"] }); // "?" = decide later, asked once more in the second round
    const { lines } = await runYes(dir);
    expect(lines.find((line) => line.startsWith("detected:"))).toContain("(not used with --yes; pass --description to use it)");
  });

  it("still offers the detected description as the default answer of the question", async () => {
    const dir = await withDescription();
    const { prompter } = await run(dir);
    expect(prompter.defaults["description"]).toBe(DESCRIPTION);
  });

  it("prints the detected line on a --dry-run with --yes too, and writes nothing", async () => {
    const dir = await withDescription();
    const before = await readdir(dir);
    const { lines } = await runYes(dir, { dryRun: true });
    expect(lines.some((line) => line.startsWith("detected: name"))).toBe(true);
    expect(await readdir(dir)).toEqual(before);
  });
});

// Task 13: `seance init` creates DECISIONS.md once and never writes it again (seance-init 11.1-11.3).
describe("runInit: DECISIONS.md (Task 13)", () => {
  const RULE = "After every task, add an entry at the end of DECISIONS.md";
  it("a fresh `init --yes` creates DECISIONS.md from the template and adds the rule to the steering file and the AGENTS.md block", async () => {
    const dir = await makeDir();
    const { code, lines } = await runYes(dir);
    expect(code).toBe(0);
    expect(await readFile(join(dir, "DECISIONS.md"), "utf8")).toBe(DECISIONS_TEMPLATE);
    expect(labelOf(lines, "DECISIONS.md")).toBe("created");
    expect(await readFile(join(dir, ".kiro/steering/seance-project.md"), "utf8")).toContain(RULE);
    expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toContain(RULE);
    expect(lines.join("\n")).toContain("`PROJECT.md`, `DECISIONS.md`, `.seance/config.json`");
    expect(Object.keys((await readJson(dir, ".seance/manifest.json")).records)).not.toContain("DECISIONS.md");
  });
  it("a second run reports it unchanged", async () => {
    const dir = await makeDir();
    await runYes(dir);
    const second = await runYes(dir);
    expect(labelOf(second.lines, "DECISIONS.md")).toBe("unchanged");
    expect(await readFile(join(dir, "DECISIONS.md"), "utf8")).toBe(DECISIONS_TEMPLATE);
  });
  it("a user-edited or agent-extended DECISIONS.md stays byte-identical (an empty one too)", async () => {
    for (const content of ["# My own log\n", `${DECISIONS_TEMPLATE}\n## 2026-12-01 Task 1: x\n- Built: y\n`, ""]) {
      const dir = await makeDir();
      await writeFile(join(dir, "DECISIONS.md"), content);
      const { code, lines } = await runYes(dir);
      expect(code).toBe(0);
      expect(labelOf(lines, "DECISIONS.md")).toBe("unchanged");
      expect(await readFile(join(dir, "DECISIONS.md"), "utf8")).toBe(content);
    }
  });
  it("a Latin-1 DECISIONS.md is skipped as not Seance's and stays byte-identical", async () => {
    const dir = await makeDir();
    const bytes = Buffer.from("# D\xE9cisions\n", "latin1");
    await writeFile(join(dir, "DECISIONS.md"), bytes);
    const { code, lines } = await runYes(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, "DECISIONS.md")).toBe("skipped (not Seance's)");
    expect(await readFile(join(dir, "DECISIONS.md"))).toEqual(bytes);
  });
  it("a folder named DECISIONS.md is skipped as not Seance's", async () => {
    const dir = await makeDir();
    await mkdir(join(dir, "DECISIONS.md"));
    const { code, lines } = await runYes(dir);
    expect(code).toBe(0);
    expect(labelOf(lines, "DECISIONS.md")).toBe("skipped (not Seance's)");
  });
  it("`--targets agents-md` still creates it", async () => {
    const dir = await makeDir();
    const { code } = await runYes(dir, { targets: "agents-md" });
    expect(code).toBe(0);
    expect(await readFile(join(dir, "DECISIONS.md"), "utf8")).toBe(DECISIONS_TEMPLATE);
    expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toContain(RULE);
  });
  it("`--dry-run` lists it and writes nothing", async () => {
    const dir = await makeDir();
    const { code, lines } = await runYes(dir, { dryRun: true });
    expect(code).toBe(0);
    expect(labelOf(lines, "DECISIONS.md")).toBe("created");
    expect(await readdir(dir)).toEqual([]);
  });
});
