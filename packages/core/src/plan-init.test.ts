// Tests for planInit: example cases for AGENTS.md, PROJECT.md, tracked files and the manifest,
// plus property P7 (what a plan may write) and P8 (a second run changes nothing).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CHECKLIST_IDS, InitAnswersSchema, type ChecklistId, type InitAnswers } from "./init-checklist.js";
import { DECISIONS_TEMPLATE, renderInitFiles, type RenderedUnit } from "./init-templates.js";
import { AUTO_END, AUTO_START, RULES_END, RULES_START, findBlock } from "./markers.js";
import { MAX_MANIFEST_RECORDS, TEMPLATE_VERSION, type InitSettings, type Manifest, type ManifestRecord } from "./seance-config.js";
import { arbAnswers, arbSettings } from "./test-support/arb-answers.js";
import { MANIFEST_PATH, contentHash, planInit, type Existing, type InitPlan, type PlannedWrite } from "./write-plan.js";

const BOTH: InitSettings = { targets: ["kiro", "agents-md"], gateMode: "strict", version: "0.0.0-test" };
const EMPTY: Manifest = { schemaVersion: 1, records: {} };
const FULL: Record<ChecklistId, string> = {
  projectName: "todo-app",
  description: "A small todo list",
  audience: "Just me, a learning project",
  language: "TypeScript",
  framework: "React",
  packageManager: "npm",
  testRunner: "vitest",
  experience: "beginner",
  outOfScope: "No user accounts",
  conventions: "Use named exports",
};

function answersOf(values: Partial<Record<ChecklistId, string>>): InitAnswers {
  const answers: InitAnswers = {};
  for (const id of CHECKLIST_IDS) {
    const value = values[id];
    if (value !== undefined) answers[id] = { value, source: "user" };
  }
  return InitAnswersSchema.parse(answers);
}

const units = (values: Partial<Record<ChecklistId, string>> = FULL, settings: InitSettings = BOTH): RenderedUnit[] =>
  renderInitFiles(answersOf(values), settings);

type Files = Map<string, Existing>;

/** The folder after the plan's writes: every write with content replaces (or adds) its file. */
function apply(files: Files, plan: InitPlan): Files {
  const next: Files = new Map(files);
  for (const write of plan.writes) if (write.content !== undefined) next.set(write.path, { type: "file", content: write.content });
  return next;
}

function writeFor(plan: InitPlan, path: string): PlannedWrite {
  const write = plan.writes.find((candidate) => candidate.path === path);
  if (write === undefined) throw new Error(`no write for ${path}`);
  return write;
}

function textOf(files: Files, path: string): string {
  const file = files.get(path);
  if (file?.type !== "file") throw new Error(`no file at ${path}`);
  return file.content;
}

function actionsOf(plan: InitPlan): Record<string, string> {
  return Object.fromEntries(plan.writes.map((write) => [write.path, write.action]));
}

/** A folder where `init` ran once with the fixed answers, and the plan that did it. */
function firstRun(values: Partial<Record<ChecklistId, string>> = FULL): { files: Files; plan: InitPlan } {
  const plan = planInit(units(values), new Map(), EMPTY);
  return { files: apply(new Map(), plan), plan };
}

const recordOf = (hash: string): ManifestRecord => ({ kind: "file", hash, template: "x", templateVersion: TEMPLATE_VERSION });

describe("planInit on an empty folder", () => {
  const { files, plan } = firstRun();

  it("creates every file, the config and the manifest, and writes the manifest last", () => {
    expect(plan.writes.map((write) => write.action)).toEqual(Array(plan.writes.length).fill("create"));
    expect(plan.writes.map((write) => write.path)).toEqual([...units().map((unit) => unit.path), MANIFEST_PATH]);
    expect(plan.warnings).toEqual([]);
  });

  it("records the seven Kiro files and the AGENTS.md block, sorted, and nothing for PROJECT.md or the config", () => {
    expect(Object.keys(plan.manifest.records)).toEqual([
      ".kiro/agents/seance-tutor.json",
      ".kiro/hooks/seance-dependency-guard.json",
      ".kiro/hooks/seance-sync.json",
      ".kiro/seance/dependency-guard.mjs",
      ".kiro/steering/seance-learning.md",
      ".kiro/steering/seance-project.md",
      ".kiro/steering/seance-security.md",
      "AGENTS.md#rules",
    ]);
    expect(plan.manifest.records["AGENTS.md#rules"]?.kind).toBe("block");
    const project = units().find((unit) => unit.path === ".kiro/steering/seance-project.md");
    expect(plan.manifest.records[".kiro/steering/seance-project.md"]).toEqual({
      kind: "file",
      hash: contentHash(project?.kind === "file" ? project.content : ""),
      template: "steering-project",
      templateVersion: TEMPLATE_VERSION,
    });
  });

  it("writes the manifest as sorted two-space JSON that matches plan.manifest", () => {
    expect(JSON.parse(textOf(files, MANIFEST_PATH))).toEqual(plan.manifest);
    expect(textOf(files, MANIFEST_PATH)).toBe(JSON.stringify(plan.manifest, null, 2) + "\n");
  });

  it("reports everything unchanged on a second run with the same answers", () => {
    const second = planInit(units(), files, plan.manifest);
    expect(new Set(second.writes.map((write) => write.action))).toEqual(new Set(["unchanged"]));
    expect(second.writes.every((write) => write.content === undefined)).toBe(true);
    expect(second.manifest).toEqual(plan.manifest);
  });
});

describe("planInit: AGENTS.md", () => {
  const rulesPath = "AGENTS.md";
  const run = (agents: Existing | undefined, manifest: Manifest = EMPTY, values = FULL) => {
    const files: Files = new Map();
    if (agents !== undefined) files.set(rulesPath, agents);
    return planInit(units(values), files, manifest);
  };

  it("creates it as a heading plus the block when it is missing", () => {
    const plan = run(undefined);
    const write = writeFor(plan, rulesPath);
    expect(write.action).toBe("create");
    expect(write.content?.startsWith("# AGENTS.md\n\n" + RULES_START + "\n")).toBe(true);
    expect(plan.manifest.records["AGENTS.md#rules"]).toBeDefined();
  });

  it("appends the block to a file without markers and keeps the existing text as a prefix", () => {
    const mine = "# House rules\n- tabs\n";
    const write = writeFor(run({ type: "file", content: mine }), rulesPath);
    expect(write.action).toBe("append-rules");
    expect(write.content?.startsWith(mine)).toBe(true);
    expect(findBlock(write.content ?? "", RULES_START, RULES_END).state).toBe("ok");
  });

  it("appends with CRLF when the file uses CRLF", () => {
    const write = writeFor(run({ type: "file", content: "# Mine\r\n- tabs\r\n" }), rulesPath);
    expect(write.content).toContain(`${RULES_START}\r\n`);
    expect(write.content?.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("skips a block with no manifest record as not Seance's, and drops no other record", () => {
    const { files } = firstRun();
    const plan = planInit(units(), files, EMPTY);
    expect(writeFor(plan, rulesPath).action).toBe("skip-foreign");
    expect(plan.manifest.records["AGENTS.md#rules"]).toBeUndefined();
  });

  it("reports an untouched block as unchanged and updates it when the answers change, leaving the outside alone", () => {
    const { files, plan } = firstRun();
    const withNotes = new Map(files);
    withNotes.set(rulesPath, { type: "file", content: "# Top\n\n" + textOf(files, rulesPath).replace("# AGENTS.md\n\n", "") + "\nMy notes\n" });
    expect(writeFor(planInit(units(), withNotes, plan.manifest), rulesPath).action).toBe("unchanged");

    const changed = planInit(units({ ...FULL, audience: "Public users on the web" }), withNotes, plan.manifest);
    const write = writeFor(changed, rulesPath);
    expect(write.action).toBe("update");
    const before = textOf(withNotes, rulesPath);
    const after = write.content ?? "";
    expect(after.slice(0, after.indexOf(RULES_START))).toBe(before.slice(0, before.indexOf(RULES_START)));
    expect(after.slice(after.indexOf(RULES_END))).toBe(before.slice(before.indexOf(RULES_END)));
    expect(after).toContain("Public users on the web");
    expect(after.endsWith("\nMy notes\n")).toBe(true);
    expect(changed.manifest.records["AGENTS.md#rules"]?.hash).not.toBe(plan.manifest.records["AGENTS.md#rules"]?.hash);
  });

  it("updates a CRLF block with CRLF line endings", () => {
    const { files, plan } = firstRun();
    const crlf = new Map(files);
    crlf.set(rulesPath, { type: "file", content: textOf(files, rulesPath).replaceAll("\n", "\r\n") });
    const write = writeFor(planInit(units({ ...FULL, audience: "Public users on the web" }), crlf, plan.manifest), rulesPath);
    expect(write.action).toBe("update");
    expect(write.content?.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("skips an edited block and keeps its record", () => {
    const { files, plan } = firstRun();
    const edited = new Map(files);
    edited.set(rulesPath, { type: "file", content: textOf(files, rulesPath).replace("Avoid package versions", "Avoid nothing, versions") });
    const next = planInit(units({ ...FULL, audience: "Public users on the web" }), edited, plan.manifest);
    expect(writeFor(next, rulesPath).action).toBe("skip-edited");
    expect(writeFor(next, rulesPath).content).toBeUndefined();
    expect(next.manifest.records["AGENTS.md#rules"]).toEqual(plan.manifest.records["AGENTS.md#rules"]);
  });

  it("leaves a broken marker pair alone and warns", () => {
    for (const text of [`${RULES_END}\n${RULES_START}\n`, `${RULES_START}\nonly a start\n`, `${RULES_START}\n${RULES_END}\n${RULES_START}\n${RULES_END}\n`]) {
      const plan = run({ type: "file", content: text });
      expect(writeFor(plan, rulesPath)).toEqual({ path: rulesPath, action: "skip-broken-markers" });
      expect(plan.warnings).toEqual(["AGENTS.md has a broken seance:rules block; fix the markers by hand"]);
    }
  });

  it("skips a symlink or other non-file", () => {
    expect(writeFor(run({ type: "other" }), rulesPath)).toEqual({ path: rulesPath, action: "skip-foreign" });
  });
});

describe("planInit: PROJECT.md", () => {
  const run = (project: Existing | undefined) => {
    const files: Files = new Map();
    if (project !== undefined) files.set("PROJECT.md", project);
    return planInit(units(), files, EMPTY);
  };

  it("creates it from the template when it is missing", () => {
    const write = writeFor(run(undefined), "PROJECT.md");
    expect(write.action).toBe("create");
    expect(write.content?.startsWith("# PROJECT.md: todo-app\n")).toBe(true);
  });

  it("appends the marker pair to a file without markers and changes nothing before it", () => {
    const mine = "# My project\n\nSome text.";
    const write = writeFor(run({ type: "file", content: mine }), "PROJECT.md");
    expect(write.action).toBe("append-markers");
    expect(write.content).toBe(`${mine}\n\n${AUTO_START}\n_Filled by \`seance sync\` after each Kiro task._\n${AUTO_END}\n`);
  });

  it("leaves a file with one well-formed pair as it is", () => {
    const text = `# P\n${AUTO_START}\nold auto text\n${AUTO_END}\nafter\n`;
    expect(writeFor(run({ type: "file", content: text }), "PROJECT.md")).toEqual({ path: "PROJECT.md", action: "unchanged" });
  });

  it("leaves broken markers alone and warns", () => {
    for (const text of [`${AUTO_END}\n${AUTO_START}\n`, `${AUTO_START}\nno end\n`, `${AUTO_START}${AUTO_END}${AUTO_START}${AUTO_END}`]) {
      const plan = run({ type: "file", content: text });
      expect(writeFor(plan, "PROJECT.md")).toEqual({ path: "PROJECT.md", action: "skip-broken-markers" });
      expect(plan.warnings).toEqual(["PROJECT.md has a broken seance:auto section; fix the markers by hand"]);
    }
  });

  it("skips a symlink or other non-file and never records PROJECT.md", () => {
    const plan = run({ type: "other" });
    expect(writeFor(plan, "PROJECT.md").action).toBe("skip-foreign");
    expect(Object.keys(plan.manifest.records)).not.toContain("PROJECT.md");
  });
});

describe("planInit: tracked files and the manifest", () => {
  it("skips a file with no record as not Seance's, and a changed file as edited", () => {
    const { files, plan } = firstRun();
    const path = ".kiro/steering/seance-security.md";
    const foreign = planInit(units(), files, { schemaVersion: 1, records: Object.fromEntries(Object.entries(plan.manifest.records).filter(([key]) => key !== path)) });
    expect(writeFor(foreign, path).action).toBe("skip-foreign");
    expect(foreign.manifest.records[path]).toBeUndefined();

    const edited = new Map(files);
    edited.set(path, { type: "file", content: textOf(files, path) + "- my own rule\n" });
    const next = planInit(units(), edited, plan.manifest);
    expect(writeFor(next, path).action).toBe("skip-edited");
    expect(next.manifest.records[path]).toEqual(plan.manifest.records[path]);
  });

  it("counts a file the user changed back as unedited again", () => {
    const { files, plan } = firstRun();
    const path = ".kiro/steering/seance-security.md";
    const edited = new Map(files);
    edited.set(path, { type: "file", content: "edited\n" });
    const second = planInit(units(), edited, plan.manifest);
    expect(writeFor(second, path).action).toBe("skip-edited");
    const third = planInit(units(), files, second.manifest);
    expect(writeFor(third, path).action).toBe("unchanged");
  });

  it("updates a tracked file whose template output changed and records the new hash", () => {
    const { files, plan } = firstRun();
    const path = ".kiro/steering/seance-project.md";
    const next = planInit(units({ ...FULL, description: "A bigger todo list" }), files, plan.manifest);
    const write = writeFor(next, path);
    expect(write.action).toBe("update");
    expect(write.content).toContain("A bigger todo list");
    expect(write.record?.hash).toBe(contentHash(write.content ?? ""));
    expect(next.manifest.records[path]).toEqual(write.record);
  });

  it("drops the record of a tracked path that is now a symlink or other non-file", () => {
    const { files, plan } = firstRun();
    const path = ".kiro/hooks/seance-sync.json";
    const odd = new Map(files);
    odd.set(path, { type: "other" });
    const next = planInit(units(), odd, plan.manifest);
    expect(writeFor(next, path).action).toBe("skip-foreign");
    expect(next.manifest.records[path]).toBeUndefined();
  });

  it("keeps the records of files that this run does not render", () => {
    const { files, plan } = firstRun();
    const next = planInit(units(FULL, { ...BOTH, targets: ["agents-md"] }), files, plan.manifest);
    expect(Object.keys(next.manifest.records)).toEqual(Object.keys(plan.manifest.records));
  });

  it("never plans more than 50 records, and keeps the ones it renders", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_MANIFEST_RECORDS }, (_, i) => [`other/file-${i}.md`, recordOf("fnv1a32:00000000")]));
    const plan = planInit(units(), new Map(), { schemaVersion: 1, records: many });
    expect(Object.keys(plan.manifest.records).length).toBeLessThanOrEqual(MAX_MANIFEST_RECORDS);
    expect(plan.manifest.records["AGENTS.md#rules"]).toBeDefined();
    expect(plan.manifest.records[".kiro/hooks/seance-sync.json"]).toBeDefined();
  });

  it("treats a manifest that is identical to the one on disk as unchanged, and a different one as update", () => {
    const { files, plan } = firstRun();
    expect(writeFor(planInit(units(), files, plan.manifest), MANIFEST_PATH).action).toBe("unchanged");
    const stale = new Map(files);
    stale.set(MANIFEST_PATH, { type: "file", content: '{ "schemaVersion": 1, "records": {} }\n' });
    expect(writeFor(planInit(units(), stale, plan.manifest), MANIFEST_PATH).action).toBe("update");
  });

  it("does not write to a manifest path that is not a regular file", () => {
    const { files, plan } = firstRun();
    const odd = new Map(files);
    odd.set(MANIFEST_PATH, { type: "other" });
    expect(writeFor(planInit(units(), odd, plan.manifest), MANIFEST_PATH)).toEqual({ path: MANIFEST_PATH, action: "skip-foreign" });
  });

  it("updates the config when it differs and leaves a CRLF copy of the same text alone", () => {
    const { files, plan } = firstRun();
    const path = ".seance/config.json";
    expect(writeFor(planInit(units(), files, plan.manifest), path).action).toBe("unchanged");
    const crlf = new Map(files);
    crlf.set(path, { type: "file", content: textOf(files, path).replaceAll("\n", "\r\n") });
    expect(writeFor(planInit(units(), crlf, plan.manifest), path).action).toBe("unchanged");
    expect(writeFor(planInit(units({ ...FULL, audience: "Public users on the web" }), files, plan.manifest), path).action).toBe("update");
  });

  it("records only the AGENTS.md block when AGENTS.md is the only target", () => {
    const plan = planInit(units(FULL, { ...BOTH, targets: ["agents-md"] }), new Map(), EMPTY);
    expect(Object.keys(plan.manifest.records)).toEqual(["AGENTS.md#rules"]);
  });
});

// ---- Properties P7 and P8 ----

/** One choice per unit path: what is on disk there before the run. */
const EXISTING_CHOICES = 9;
/** One choice per record key: none, a record that matches what is on disk, or a random record. */
const RECORD_CHOICES = 3;

function renderedText(unit: RenderedUnit): string {
  return unit.kind === "block" ? unit.newFile : unit.content;
}

function existingFor(unit: RenderedUnit, choice: number, noise: string): Existing | undefined {
  const rendered = renderedText(unit);
  switch (choice) {
    case 0:
      return undefined;
    case 1:
      return { type: "other" };
    case 2:
      return { type: "file", content: noise };
    case 3:
      return { type: "file", content: rendered };
    case 4:
      return { type: "file", content: rendered.replaceAll("\n", "\r\n") };
    case 5:
      return { type: "file", content: "\uFEFF" + rendered };
    case 6:
      return { type: "file", content: "# Mine\n- no markers here\n" };
    case 7: {
      // An older version: a different body for the block, a different text for a file.
      if (unit.kind === "block") return { type: "file", content: unit.newFile.replace(unit.body, "old rules\n") };
      return { type: "file", content: rendered + "older version\n" };
    }
    default: {
      // Broken markers for the two marker files, an edited file otherwise.
      if (unit.kind === "block") return { type: "file", content: `${RULES_START}\nno end marker\n` };
      if (unit.kind === "create-only") return { type: "file", content: `${AUTO_END}\n${AUTO_START}\n` };
      return { type: "file", content: rendered + "edited\n" };
    }
  }
}

function manifestKey(unit: RenderedUnit): string {
  return unit.kind === "block" ? "AGENTS.md#rules" : unit.path;
}

/** The hash a "matching" record holds: of the file text, or of the text between the markers for the block. */
function matchingHash(unit: RenderedUnit, existing: Existing | undefined): string {
  if (existing?.type !== "file") return contentHash("nothing");
  if (unit.kind === "block") {
    const block = findBlock(existing.content, RULES_START, RULES_END);
    return contentHash(block.state === "ok" ? block.body : "no block");
  }
  return contentHash(existing.content);
}

const arbWorld = fc.record({
  answers: arbAnswers,
  settings: arbSettings,
  existingChoices: fc.array(fc.integer({ min: 0, max: EXISTING_CHOICES - 1 }), { minLength: 10, maxLength: 10 }),
  recordChoices: fc.array(fc.integer({ min: 0, max: RECORD_CHOICES - 1 }), { minLength: 10, maxLength: 10 }),
  noise: fc.string({ maxLength: 40 }),
  manifestChoice: fc.integer({ min: 0, max: 3 }),
});

function buildWorld(world: { answers: InitAnswers; settings: InitSettings; existingChoices: number[]; recordChoices: number[]; noise: string; manifestChoice: number }) {
  const rendered = renderInitFiles(world.answers, world.settings);
  const files: Files = new Map();
  const records: Record<string, ManifestRecord> = {};
  rendered.forEach((unit, index) => {
    const existing = existingFor(unit, world.existingChoices[index] ?? 0, world.noise);
    if (existing !== undefined) files.set(unit.path, existing);
    const recordChoice = world.recordChoices[index] ?? 0;
    if (recordChoice === 1) records[manifestKey(unit)] = { kind: unit.kind === "block" ? "block" : "file", hash: matchingHash(unit, existing), template: "t", templateVersion: 1 };
    if (recordChoice === 2) records[manifestKey(unit)] = { kind: "file", hash: "fnv1a32:deadbeef", template: "t", templateVersion: 1 };
  });
  const manifestFile: (Existing | undefined)[] = [undefined, { type: "other" }, { type: "file", content: world.noise }, { type: "file", content: "{}\n" }];
  const manifestExisting = manifestFile[world.manifestChoice];
  if (manifestExisting !== undefined) files.set(MANIFEST_PATH, manifestExisting);
  const manifest: Manifest = { schemaVersion: 1, records };
  return { rendered, files, manifest };
}

describe("P7: what a plan may write", () => {
  it("creates only absent paths, updates only matching records, appends to the existing text and never writes to a non-file", () => {
    fc.assert(
      fc.property(arbWorld, (world) => {
        const { rendered, files, manifest } = buildWorld(world);
        const plan = planInit(rendered, files, manifest);
        expect(plan.writes.map((write) => write.path)).toEqual([...rendered.map((unit) => unit.path), MANIFEST_PATH]);
        for (const write of plan.writes) {
          const existing = files.get(write.path);
          const hasContent = write.content !== undefined;
          expect(hasContent, `${write.path} ${write.action}`).toBe(["create", "update", "append-markers", "append-rules"].includes(write.action));
          if (existing?.type === "other") expect(hasContent, write.path).toBe(false);
          if (write.action === "create") expect(existing, write.path).toBeUndefined();
          if (write.action.startsWith("append-")) {
            expect(existing?.type, write.path).toBe("file");
            if (existing?.type === "file") expect(write.content?.startsWith(existing.content), write.path).toBe(true);
          }
          if (write.action === "update") expect(existing?.type, write.path).toBe("file");
        }
        for (const unit of rendered) {
          const write = plan.writes.find((candidate) => candidate.path === unit.path);
          const existing = files.get(unit.path);
          if (write?.action === "update" && (unit.kind === "file" || unit.kind === "block") && existing?.type === "file") {
            const record = manifest.records[manifestKey(unit)];
            expect(record, unit.path).toBeDefined();
            expect(matchingHash(unit, existing), unit.path).toBe(record?.hash);
          }
        }
      }),
    );
  });

  it("keeps the old record of an edited or unchanged tracked file and drops the record of a foreign one", () => {
    fc.assert(
      fc.property(arbWorld, (world) => {
        const { rendered, files, manifest } = buildWorld(world);
        const plan = planInit(rendered, files, manifest);
        for (const unit of rendered) {
          if (unit.kind !== "file" && unit.kind !== "block") continue;
          const key = manifestKey(unit);
          const action = plan.writes.find((write) => write.path === unit.path)?.action;
          if (action === "skip-edited" || action === "unchanged" || action === "skip-broken-markers") expect(plan.manifest.records[key]).toEqual(manifest.records[key]);
          if (action === "skip-foreign") expect(plan.manifest.records[key]).toBeUndefined();
          if (action === "create" || action === "update" || action === "append-rules") expect(plan.manifest.records[key]?.hash).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
        }
        expect(Object.keys(plan.manifest.records)).toEqual(Object.keys(plan.manifest.records).sort());
      }),
    );
  });
});

describe("P8: a second run changes nothing", () => {
  it("plans only unchanged and skipped actions with no content after applying the first plan", () => {
    fc.assert(
      fc.property(arbWorld, (world) => {
        const { rendered, files, manifest } = buildWorld(world);
        const first = planInit(rendered, files, manifest);
        const second = planInit(rendered, apply(files, first), first.manifest);
        for (const write of second.writes) {
          expect(["unchanged", "skip-edited", "skip-foreign", "skip-broken-markers"], `${write.path}: ${write.action}`).toContain(write.action);
          expect(write.content, write.path).toBeUndefined();
        }
        expect(second.manifest).toEqual(first.manifest);
        // The folder is byte-for-byte the same after the second plan.
        expect(apply(apply(files, first), second)).toEqual(apply(files, first));
      }),
    );
  });

  it("keeps the actions of the files it skipped", () => {
    fc.assert(
      fc.property(arbWorld, (world) => {
        const { rendered, files, manifest } = buildWorld(world);
        const first = planInit(rendered, files, manifest);
        const second = planInit(rendered, apply(files, first), first.manifest);
        const firstActions = actionsOf(first);
        const secondActions = actionsOf(second);
        for (const [path, action] of Object.entries(firstActions)) {
          if (action.startsWith("skip-")) expect(secondActions[path], path).toBe(action);
        }
      }),
    );
  });
});
describe("DL7: DECISIONS.md is create-only", () => {
  it("is created from exactly the template when missing, with no manifest record", () => {
    const plan = planInit(units(), new Map(), EMPTY);
    const write = writeFor(plan, "DECISIONS.md");
    expect(write.action).toBe("create");
    expect(write.content).toBe(DECISIONS_TEMPLATE);
    expect(write.record).toBeUndefined();
    expect(Object.keys(plan.manifest.records)).not.toContain("DECISIONS.md");
  });
  it("is never written when it exists as any file text (the user or an agent edited it)", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.constant(""), fc.constant(DECISIONS_TEMPLATE)), (content) => {
        const plan = planInit(units(), new Map<string, Existing>([["DECISIONS.md", { type: "file", content }]]), EMPTY);
        const write = writeFor(plan, "DECISIONS.md");
        expect(write.action).toBe("unchanged");
        expect(write.content).toBeUndefined();
      }),
    );
  });
  it("is skipped as foreign when it is not a regular file", () => {
    const plan = planInit(units(), new Map<string, Existing>([["DECISIONS.md", { type: "other" }]]), EMPTY);
    expect(writeFor(plan, "DECISIONS.md")).toEqual({ path: "DECISIONS.md", action: "skip-foreign" });
  });
  it("is planned for every target, and a second run reports it unchanged", () => {
    for (const targets of [["kiro"], ["agents-md"]] as const) {
      const rendered = units(FULL, { ...BOTH, targets: [...targets] });
      const first = planInit(rendered, new Map(), EMPTY);
      expect(writeFor(first, "DECISIONS.md").action).toBe("create");
      const second = planInit(rendered, apply(new Map(), first), first.manifest);
      expect(writeFor(second, "DECISIONS.md").action).toBe("unchanged");
    }
  });
});
