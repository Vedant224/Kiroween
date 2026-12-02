// `seance init`: reads the target folder, asks the checklist questions, plans the files with @seance/core and writes them.
// All decisions are made by pure functions in core; the disk work is in ../init-fs.ts and the questions in ../init-questions.ts.
import { readdir, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
  CHECKLIST,
  InitAnswersSchema,
  MANIFEST_PATH,
  ManifestSchema,
  SeanceConfigSchema,
  cleanAnswerText,
  detectProject,
  evaluateChecklist,
  firstIssuePath,
  planInit,
  renderInitFiles,
} from "@seance/core";
import type {
  ChecklistId,
  Detected,
  Existing,
  GateMode,
  InitAnswers,
  InitSettings,
  Manifest,
  PlanAction,
  PlannedWrite,
  SeanceConfig,
  Target,
} from "@seance/core";
import { applyPlan, readExisting, resolveRoot, type OtherReason, type WriteOps } from "../init-fs.js";
import { answersWithoutQuestions, askEverything, withUndecided, type KnownAnswers } from "../init-questions.js";
import { PromptCancelled, type Prompter } from "../prompter.js";

export interface InitOptions {
  dir?: string;
  yes?: boolean;
  dryRun?: boolean;
  targets?: string;
  gate?: string;
  name?: string;
  description?: string;
  audience?: string;
  language?: string;
  framework?: string;
  packageManager?: string;
  testRunner?: string;
  experience?: string;
  outOfScope?: string;
  conventions?: string;
}

export interface InitDeps {
  cwd: string; // used to resolve a relative --dir
  prompter: Prompter;
  isTTY: boolean;
  out: (line: string) => void;
  version: string; // the seance-cli version, stored as `createdWith`
  fs?: Partial<WriteOps>; // tests only: replace mkdir / writeFile / rename / rm to make a write fail at a chosen step
}

const ALL_TARGETS: Target[] = ["kiro", "agents-md"];
const GATE_MODES: GateMode[] = ["off", "soft", "strict"];
const MAX_PACKAGE_JSON_BYTES = 1_000_000;
const MAX_SEANCE_FILE_BYTES = 256 * 1024;
const MAX_MANAGED_FILE_BYTES = 1_000_000;

// The command line flag of each checklist item, and the property commander puts its value in.
const FLAGS: Record<ChecklistId, { flag: string; option: keyof InitOptions }> = {
  projectName: { flag: "--name", option: "name" },
  description: { flag: "--description", option: "description" },
  audience: { flag: "--audience", option: "audience" },
  language: { flag: "--language", option: "language" },
  framework: { flag: "--framework", option: "framework" },
  packageManager: { flag: "--package-manager", option: "packageManager" },
  testRunner: { flag: "--test-runner", option: "testRunner" },
  experience: { flag: "--experience", option: "experience" },
  outOfScope: { flag: "--out-of-scope", option: "outOfScope" },
  conventions: { flag: "--conventions", option: "conventions" },
};

const ACTION_LABELS: Record<PlanAction, string> = {
  create: "created",
  update: "updated",
  unchanged: "unchanged",
  "append-markers": "appended markers",
  "append-rules": "appended rules",
  "skip-edited": "skipped (edited)",
  "skip-foreign": "skipped (not Seance's)",
  "skip-broken-markers": "skipped (broken markers)",
};

/** A mistake in the options or in a file the user must fix. Printed as one line, exit code 1. */
class UsageError extends Error {}

/** Runs `seance init`. Returns the exit code and never calls `process.exit`. */
export async function runInit(options: InitOptions, deps: InitDeps): Promise<number> {
  try {
    return await initFlow(options, deps);
  } catch (error) {
    if (error instanceof UsageError) {
      deps.out(error.message);
      return 1;
    }
    if (error instanceof PromptCancelled) {
      deps.out("init cancelled, nothing written");
      return 130;
    }
    throw error;
  }
}

/** The whole command: check options, read the folder, collect answers, plan, then print the plan or write it. */
async function initFlow(options: InitOptions, deps: InitDeps): Promise<number> {
  // 1. Check the options before anything else.
  const targetsFlag = parseTargets(options.targets);
  const gateFlag = parseGate(options.gate);
  const flagAnswers = parseFlagAnswers(options);
  const root = resolve(deps.cwd, options.dir ?? ".");
  if (!(await isDirectory(root))) throw new UsageError(`--dir ${options.dir ?? "."} does not exist or is not a folder`);
  if (!deps.isTTY && options.yes !== true) {
    throw new UsageError("seance init needs a terminal; run it with --yes to use defaults");
  }

  // 2. Read what is in the folder. Every path is built under the real path of the root (open question 42).
  const fsRoot = await resolveRoot(root);
  const warnings: string[] = [];
  const config = await readConfig(fsRoot);
  const manifest = await readManifest(fsRoot, warnings);
  const rootNames = (await readdir(fsRoot)).sort();
  const packageJson = await readExisting(fsRoot, "package.json", MAX_PACKAGE_JSON_BYTES);
  const detected = detectProject({
    folderName: basename(root),
    packageJson: packageJson?.type === "file" ? packageJson.content : undefined,
    rootNames,
  });
  const targets = targetsFlag ?? config?.targets ?? ALL_TARGETS;
  const gateDefault = gateFlag ?? config?.gate.mode ?? "strict";

  // 3. Collect the answers. Nothing is written until every question is answered (9.1).
  const known: KnownAnswers = { flags: flagAnswers, stored: config?.answers ?? {}, detected, prompter: deps.prompter };
  let collected: InitAnswers;
  let gateMode: GateMode = gateDefault;
  if (options.yes === true) {
    collected = answersWithoutQuestions(known);
  } else {
    const asked = await askEverything(known, gateFlag, gateDefault, deps.out);
    collected = asked.answers;
    gateMode = asked.gateMode;
  }
  const answers = withUndecided(collected);

  // 4. Check, render and plan.
  const checked = InitAnswersSchema.safeParse(answers);
  if (!checked.success) throw new UsageError(`the answers are not valid: ${firstIssuePath(checked.error)}`);
  const settings: InitSettings = { targets: [...targets], gateMode, version: deps.version };
  const units = renderInitFiles(answers, settings, config);
  const existing = new Map<string, Existing>();
  for (const path of [...units.map((unit) => unit.path), MANIFEST_PATH]) {
    const found = await readExisting(fsRoot, path, MAX_MANAGED_FILE_BYTES);
    if (found !== undefined) existing.set(path, found);
  }
  const plan = planInit(units, existing, manifest);
  warnings.push(...plan.warnings);
  const checklist = evaluateChecklist(answers);
  const detectedLine = options.yes === true ? describeDetected(detected, descriptionSource(flagAnswers, known.stored)) : undefined;

  // 5. Dry run: show the plan and stop.
  if (options.dryRun === true) {
    deps.out(`Dry run in ${root}: nothing is written.`);
    if (detectedLine !== undefined) deps.out(detectedLine);
    printWarnings(deps, warnings);
    printWrites(deps, plan.writes, new Map());
    deps.out(`Checklist ${checklist.percent}%`);
    return 0;
  }

  // 6. Write, manifest last.
  const result = await applyPlan(fsRoot, plan, existing, manifest, deps.out, deps.fs);
  if (result.failed) return 1;

  // 7. Summary.
  deps.out(`Seance init in ${root}`);
  if (detectedLine !== undefined) deps.out(detectedLine);
  printWarnings(deps, warnings);
  printWrites(deps, plan.writes, result.labels);
  deps.out(`Checklist ${checklist.percent}%` + (checklist.undecided.length > 0 ? ` (undecided: ${checklist.undecided.join(", ")})` : ""));
  const descriptionSkipped = options.yes === true && detected.description !== undefined && answers.description?.source === "undecided";
  printTips(deps, targets, plan.writes, checklist.undecided, descriptionSkipped);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Options

/** `--targets kiro,agents-md` as a list; undefined when the flag is absent. A bad entry is a usage error (1.6). */
function parseTargets(raw: string | undefined): Target[] | undefined {
  if (raw === undefined) return undefined;
  const parts = raw.split(",").map((part) => part.trim().toLowerCase());
  const valid = parts.length > 0 && parts.every((part) => part === "kiro" || part === "agents-md");
  if (!valid) throw new UsageError("--targets must be a comma-separated list of: kiro, agents-md");
  return ALL_TARGETS.filter((target) => parts.includes(target));
}

/** `--gate off|soft|strict`; undefined when the flag is absent. */
function parseGate(raw: string | undefined): GateMode | undefined {
  if (raw === undefined) return undefined;
  const mode = GATE_MODES.find((candidate) => candidate === raw.trim().toLowerCase());
  if (mode === undefined) throw new UsageError("--gate must be one of: off, soft, strict");
  return mode;
}

/** The answers given with flags (source `user`). A bad value is a usage error (1.6). */
function parseFlagAnswers(options: InitOptions): InitAnswers {
  const answers: InitAnswers = {};
  for (const item of CHECKLIST) {
    const { flag, option } = FLAGS[item.id];
    const raw = options[option];
    if (typeof raw !== "string") continue;
    const match = item.choices?.find((choice) => choice.toLowerCase() === raw.trim().toLowerCase());
    if (match !== undefined) {
      answers[item.id] = { value: match, source: "user" };
    } else if (item.kind === "choice" && item.allowOther !== true) {
      throw new UsageError(`${flag} must be one of: ${(item.choices ?? []).join(", ")}`);
    } else {
      const value = cleanAnswerText(raw, item.maxLength);
      if (value === "") throw new UsageError(`${flag} must not be empty`);
      answers[item.id] = { value, source: "user" };
    }
  }
  return answers;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the folder

/** True when `path` is an existing folder. */
async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** The parsed JSON of a text (a leading BOM is ignored), or `ok: false`. */
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF+/, "")) };
  } catch {
    return { ok: false };
  }
}

/** The words for a config that is not a regular readable file (3.5, open questions 41 and 42). */
function otherReason(why: OtherReason): string {
  if (why === "not-utf8") return "not valid UTF-8";
  if (why === "unsafe-path") return "a parent folder is a symlink or not a folder";
  return "not a regular file under 256 KB";
}

/** `.seance/config.json`, or undefined when absent. An invalid file stops the run before anything is written (3.5). */
async function readConfig(fsRoot: string): Promise<SeanceConfig | undefined> {
  const file = await readExisting(fsRoot, ".seance/config.json", MAX_SEANCE_FILE_BYTES);
  if (file === undefined) return undefined;
  const invalid = (why: string): UsageError => new UsageError(`.seance/config.json is invalid: ${why}; fix or delete it`);
  if (file.type === "other") throw invalid(otherReason(file.why));
  const json = parseJson(file.content);
  if (!json.ok) throw invalid("not valid JSON");
  const parsed = SeanceConfigSchema.safeParse(json.value);
  if (!parsed.success) throw invalid(firstIssuePath(parsed.error));
  return parsed.data as SeanceConfig;
}

/**
 * `.seance/manifest.json`. An invalid one counts as empty, with a warning, and is replaced (5.9). One that is not a
 * regular UTF-8 file counts as empty too, with a different warning, and is left as it is (the plan will not write it).
 */
async function readManifest(fsRoot: string, warnings: string[]): Promise<Manifest> {
  const empty: Manifest = { schemaVersion: 1, records: {} };
  const file = await readExisting(fsRoot, MANIFEST_PATH, MAX_MANAGED_FILE_BYTES);
  if (file === undefined) return empty;
  const skipped = "so every existing Seance file is treated as not Seance's and skipped";
  if (file.type === "other") {
    warnings.push(`.seance/manifest.json is not a regular UTF-8 file, ${skipped}, and the manifest is left as it is`);
    return empty;
  }
  const tooBig = Buffer.byteLength(file.content) > MAX_SEANCE_FILE_BYTES; // over 256 KB counts as invalid (3.6)
  const json = tooBig ? { ok: false as const } : parseJson(file.content);
  const parsed = json.ok ? ManifestSchema.safeParse(json.value) : undefined;
  if (parsed === undefined || !parsed.success) {
    warnings.push(`.seance/manifest.json is invalid, ${skipped}`);
    return empty;
  }
  return parsed.data as Manifest;
}

// ---------------------------------------------------------------------------------------------------------------
// Output

/** Where the description of a `--yes` run comes from instead of package.json: the flag, a stored answer, or nowhere (1.3). */
type DescriptionSource = "flag" | "stored" | "none";

function descriptionSource(flags: InitAnswers, stored: InitAnswers): DescriptionSource {
  if (flags.description !== undefined) return "flag";
  // A stored answer counts only when it is not `undecided` (open question 36c), the same rule `--yes` uses.
  if (stored.description !== undefined && stored.description.source !== "undecided") return "stored";
  return "none";
}

/** The note after the detected description: the real reason it is not used (1.8). */
const DESCRIPTION_NOTES: Record<DescriptionSource, string> = {
  flag: "not used: --description was given",
  stored: "not used: the description stored in .seance/config.json is used",
  none: "not used with --yes; pass --description to use it",
};

/** The `--yes` line that lists everything `detectProject` found; undefined when it found nothing (1.8). */
function describeDetected(detected: Detected, source: DescriptionSource): string | undefined {
  const parts: string[] = [];
  if (detected.projectName !== undefined) parts.push(`name "${detected.projectName}"`);
  if (detected.description !== undefined) parts.push(`description "${detected.description}" (${DESCRIPTION_NOTES[source]})`);
  if (detected.language !== undefined) parts.push(`language ${detected.language}`);
  if (detected.framework !== undefined) parts.push(`framework ${detected.framework}`);
  if (detected.packageManager !== undefined) parts.push(`package manager ${detected.packageManager}`);
  if (detected.testRunner !== undefined) parts.push(`test runner ${detected.testRunner}`);
  return parts.length === 0 ? undefined : `detected: ${parts.join(", ")}`;
}

/** One `warning: ...` line per warning. */
function printWarnings(deps: InitDeps, warnings: string[]): void {
  for (const warning of warnings) deps.out(`warning: ${warning}`);
}

/** One line per planned file: the label (a write that was skipped at the last moment has its own) and the path. */
function printWrites(deps: InitDeps, writes: PlannedWrite[], labels: ReadonlyMap<PlannedWrite, string>): void {
  for (const write of writes) deps.out(`  ${(labels.get(write) ?? ACTION_LABELS[write.action]).padEnd(25)} ${write.path}`);
}

/** The "Tips:" block of the summary. */
function printTips(deps: InitDeps, targets: readonly Target[], writes: PlannedWrite[], undecidedIds: string[], descriptionSkipped: boolean): void {
  deps.out("Tips:");
  deps.out("  Commit `.kiro/`, `AGENTS.md`, `PROJECT.md`, `DECISIONS.md`, `.seance/config.json` and `.seance/manifest.json`. Do not commit `.seance/state.json`.");
  if (targets.includes("kiro")) {
    deps.out("  The sync hook calls `seance sync`; install it in this project with `npm install --save-dev seance-cli` so `npx --no-install seance` finds it.");
  }
  if (targets.includes("kiro")) {
    deps.out(`  For the tutor's tools, install the Seance power or add "seance mcp" to .kiro/settings/mcp.json.`);
    deps.out("  To get a quiz in Kiro, pick `seance-tutor` in the agent selector first, then ask for a quiz: as a sub-agent it cannot continue a conversation.");
  }
  if (writes.some((write) => write.action === "skip-edited")) {
    deps.out("  Delete a skipped file and re-run `seance init` to get the new version.");
  }
  if (descriptionSkipped) {
    deps.out('  The description was not taken from package.json with --yes. Set it with `--description "..."` or run `seance init` without --yes.');
  }
  if (undecidedIds.length > 0) deps.out(`  Run \`seance init\` again to answer: ${undecidedIds.join(", ")}.`);
}
