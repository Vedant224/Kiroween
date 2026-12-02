// `seance sync`: finds what changed since the last sync (with git), updates the auto section of PROJECT.md and saves a pending
// structural quiz in `.seance/state.json`. No AI, no questions asked, safe to run from a hook. Pure decisions are in @seance/core;
// this file runs git, reads the changed files and writes the two output files.
import { lstat, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  AUTO_END,
  AUTO_START,
  DECISIONS_PATH,
  DECISION_LIMITS,
  MAP_LIMITS,
  QuizItemSchema,
  STATE_LIMITS,
  STATE_PATH,
  SeanceStateSchema,
  buildSnapshot,
  buildStructureMap,
  changeFingerprint,
  decisionCheck,
  emptyState,
  findBlock,
  generateStructuralQuestions,
  isExcludedPath,
  mergeAutoSections,
  mergeChangeLists,
  parseChangelog,
  parseNulPaths,
  parseNumstatZ,
  pickMapFiles,
  renderAutoBody,
  selectNewChanges,
  serializeState,
} from "@seance/core";
import type { ChangedFile, DecisionLogState, DecisionRead, NumstatEntry, PendingQuiz, QuizItem, RawChange, SeanceState, SourceFile, StructureMap, SyncSummary } from "@seance/core";
import { createGitRunner, type GitResult, type GitRunner } from "../git.js";
import { REAL_WRITE_OPS, checkParents, errorCode, readExisting, resolveRoot, writeAtomic, type ReadResult, type WriteOps } from "../init-fs.js";
export interface SyncOptions {
  dir?: string;
  dryRun?: boolean;
}
export interface SyncDeps {
  cwd: string; // used to resolve a relative --dir
  out: (line: string) => void;
  now: () => Date;
  git?: GitRunner; // tests: a runner with a test environment, or a fake
  fs?: Partial<WriteOps>; // tests only: make a write fail at a chosen step
  buildMap?: typeof buildStructureMap; // tests only: make the map step throw
}
const PROJECT_PATH = "PROJECT.md";
const MAX_PROJECT_BYTES = 1_000_000;
const MAX_MAP_FILE_BYTES = 102_400;
const HASH_BATCH = 50;
const QUESTION_COUNT = 5;
// A git object hash (SHA-1 or SHA-256), used for commits and for blobs.
const GIT_HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Thrown after a line was printed, to leave the flow with an exit code (from helpers that never return, such as `gitFailed`). */
class Stop extends Error {
  constructor(readonly exitCode: number) {
    super("stop");
  }
}
type Reason = Extract<GitResult, { ok: false }>["reason"];
/** Runs `seance sync`. Returns the exit code and never calls `process.exit`. */
export async function runSync(options: SyncOptions, deps: SyncDeps): Promise<number> {
  try {
    return await syncFlow(options, deps);
  } catch (error) {
    if (error instanceof Stop) return error.exitCode;
    throw error;
  }
}
function say(deps: SyncDeps, text: string): void {
  deps.out(`seance sync: ${text}`);
}
/** Prints the "git failed" line of design "Output" and leaves with exit code 0. */
function gitFailed(deps: SyncDeps, subCommand: string, reason: Reason): never {
  say(deps, reason === "not-found" ? "git not found; nothing synced" : `git ${subCommand} failed (${reason}); nothing synced`);
  throw new Stop(0);
}
/** Runs git and returns stdout; any failure prints a line and stops the sync. */
async function gitText(deps: SyncDeps, git: GitRunner, subCommand: string, args: string[]): Promise<string> {
  const result = await git(args);
  if (!result.ok) gitFailed(deps, subCommand, result.reason);
  return result.stdout;
}
function pad(value: number): string {
  return String(value).padStart(2, "0");
}
async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
/** What `.seance/state.json` held: the state, its text, and whether it can be trusted and rewritten. */
interface StateRead {
  state: SeanceState;
  text: string | undefined;
  usable: boolean;
}
async function readState(root: string): Promise<StateRead> {
  const found = await readExisting(root, STATE_PATH, STATE_LIMITS.maxBytes);
  if (found === undefined) return { state: emptyState(), text: undefined, usable: true };
  const unusable: StateRead = { state: emptyState(), text: undefined, usable: false };
  if (found.type !== "file") return unusable;
  try {
    const parsed = SeanceStateSchema.safeParse(JSON.parse(found.content));
    return parsed.success ? { state: parsed.data as SeanceState, text: found.content, usable: true } : unusable;
  } catch {
    return unusable;
  }
}
/** Reads DECISIONS.md for the decision check: missing, not a regular UTF-8 file under 256 KB (`other`), or its text. */
async function readDecisionFile(root: string): Promise<DecisionRead> {
  const found = await readExisting(root, DECISIONS_PATH, DECISION_LIMITS.maxFileBytes);
  if (found === undefined) return { type: "missing" };
  return found.type === "file" ? { type: "file", text: found.content } : { type: "other" };
}
/** The git hash of HEAD, or null when the repo has no commit. Stops the sync when git itself fails. */
async function readHead(deps: SyncDeps, git: GitRunner): Promise<string | null> {
  const inside = await git(["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok) {
    if (inside.reason === "failed") {
      say(deps, "not a git repository; nothing synced");
      throw new Stop(0);
    }
    gitFailed(deps, "rev-parse", inside.reason);
  }
  if (inside.stdout.trim() !== "true") {
    say(deps, "not a git repository; nothing synced");
    throw new Stop(0);
  }
  const head = await git(["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  if (head.ok) {
    const hash = head.stdout.trim();
    return GIT_HASH.test(hash) ? hash : null;
  }
  if (head.reason === "failed") return null; // no commit yet
  return gitFailed(deps, "rev-parse", head.reason);
}
/** The commit to compare with: the last synced commit when git still has it, else HEAD. */
async function chooseBase(deps: SyncDeps, git: GitRunner, head: string, lastCommit: string | null | undefined): Promise<string> {
  if (lastCommit === null || lastCommit === undefined || lastCommit === head || !GIT_HASH.test(lastCommit)) return head;
  const exists = await git(["cat-file", "-e", `${lastCommit}^{commit}`]);
  if (exists.ok) return lastCommit;
  if (exists.reason !== "failed") gitFailed(deps, "cat-file", exists.reason);
  say(deps, "last synced commit not found, comparing with HEAD");
  return head;
}
/** The snapshot value of one changed path: `deleted`, `other` or (set later from hash-object) a blob; undefined means "hash it". */
async function quickSnapshot(root: string, path: string): Promise<"deleted" | "other" | undefined> {
  const parents = await checkParents(root, path);
  if (parents === "absent") return "deleted";
  if (parents === "unsafe") return "other";
  try {
    const info = await lstat(join(root, ...path.split("/")));
    return info.isFile() ? undefined : "other";
  } catch (error) {
    return errorCode(error) === "ENOENT" ? "deleted" : "other";
  }
}
/** Adds the snapshot value and kind to every change; regular files are hashed by git in batches of 50. */
async function addSnapshots(deps: SyncDeps, git: GitRunner, root: string, changes: readonly RawChange[]): Promise<ChangedFile[]> {
  const values = new Map<string, string>();
  const toHash: string[] = [];
  for (const change of changes) {
    const quick = await quickSnapshot(root, change.path);
    if (quick === undefined) toHash.push(change.path);
    else values.set(change.path, quick);
  }
  for (let from = 0; from < toHash.length; from += HASH_BATCH) {
    const batch = toHash.slice(from, from + HASH_BATCH);
    const lines = (await gitText(deps, git, "hash-object", ["hash-object", "--no-filters", "--", ...batch])).split("\n").filter((line) => line !== "");
    if (lines.length !== batch.length || lines.some((line) => !GIT_HASH.test(line))) gitFailed(deps, "hash-object", "failed");
    batch.forEach((path, index) => values.set(path, `blob:${lines[index]}`));
  }
  return changes.map((change) => {
    const snapshot = values.get(change.path) ?? "other";
    const kind = snapshot === "deleted" ? "deleted" : change.untracked ? "new" : "modified";
    return { ...change, kind, snapshot };
  });
}
/** What the map and the quiz are made from. */
interface MapResult {
  files: string[];
  exportsByPath: Record<string, string[]>;
  questions: QuizItem[];
}
/** Reads the changed JS/TS files (100 KB each and in total), builds the structure map and the structural questions. */
async function buildQuiz(root: string, fresh: ChangedFile[], fingerprint: string, buildMap: typeof buildStructureMap): Promise<MapResult> {
  const sources: SourceFile[] = [];
  let total = 0;
  for (const path of pickMapFiles(fresh)) {
    const read = await readExisting(root, path, MAX_MAP_FILE_BYTES);
    if (read?.type !== "file") continue; // too large, not UTF-8 or unreadable: skipped, the sync goes on
    total += Buffer.byteLength(read.content);
    if (total > MAP_LIMITS.maxTotalBytes) break;
    sources.push({ path, content: read.content });
  }
  let map: StructureMap;
  try {
    map = buildMap(sources);
  } catch {
    return { files: [], exportsByPath: {}, questions: [] }; // for example two paths that normalise to the same path: no quiz, the sync goes on
  }
  const seed = Number.parseInt(fingerprint.slice(8), 16);
  const questions: QuizItem[] = [];
  for (const question of generateStructuralQuestions(map, { count: QUESTION_COUNT, seed })) {
    const item = QuizItemSchema.safeParse({ ...question, origin: "structural" });
    if (item.success) questions.push(item.data);
  }
  const exportsByPath: Record<string, string[]> = {};
  for (const file of map.files) {
    const names = file.exports.map((entry) => entry.name).filter((name) => name !== "*");
    exportsByPath[file.path] = [...new Set([...names, ...file.commonjsExports])];
  }
  return { files: map.files.map((file) => file.path), exportsByPath, questions };
}
/** The `Uncommitted` flag: the working tree under the target folder differs from HEAD. */
async function isUncommitted(deps: SyncDeps, git: GitRunner, base: string | null, head: string | null, changes: readonly { path: string }[], untracked: readonly string[]): Promise<boolean> {
  if (head === null || base === head) return changes.length > 0;
  if (untracked.some((path) => !isExcludedPath(path))) return true;
  const names = parseNulPaths(await gitText(deps, git, "diff", ["diff", "--name-only", "-z", "--no-ext-diff", "--relative", head, "--"]));
  return names.some((path) => !isExcludedPath(path));
}
async function syncFlow(options: SyncOptions, deps: SyncDeps): Promise<number> {
  // 1. The folder.
  const dir = resolve(deps.cwd, options.dir ?? ".");
  if (!(await isDirectory(dir))) {
    say(deps, "--dir is not a folder");
    return 1;
  }
  const root = await resolveRoot(dir);
  const git = deps.git ?? createGitRunner(root);
  // 2-3. The repo, HEAD and the state file.
  const head = await readHead(deps, git);
  const { state, text: stateText, usable } = await readState(root);
  const last = usable ? state.lastSync : undefined;
  // 4. The base commit and the change lists.
  const base = head === null ? null : await chooseBase(deps, git, head, last?.commit);
  let tracked: NumstatEntry[] = [];
  let untracked: string[];
  if (head === null || base === null) {
    untracked = parseNulPaths(await gitText(deps, git, "ls-files", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));
  } else {
    tracked = parseNumstatZ(await gitText(deps, git, "diff", ["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", base, "--"]));
    untracked = parseNulPaths(await gitText(deps, git, "ls-files", ["ls-files", "-z", "--others", "--exclude-standard"]));
  }
  const { changes, omitted } = mergeChangeLists(tracked, untracked);
  const uncommitted = await isUncommitted(deps, git, base, head, changes, untracked);
  // 5. Snapshot values, then keep what is new.
  const all = await addSnapshots(deps, git, root, changes);
  const fresh = selectNewChanges(all, last?.files);
  if (fresh.length === 0) {
    // First sync and nothing to report: record the current commit as the base, so a later commit is compared with it.
    if (last === undefined && usable && options.dryRun !== true) {
      const baselineDecisions = decisionCheck(await readDecisionFile(root), state.decisionLog);
      return recordBaseline(deps, root, { state, text: stateText, usable }, head, baselineDecisions.next);
    }
    say(deps, "no new changes since the last sync");
    return 0;
  }
  // 6. The map and the questions.
  const fingerprint = changeFingerprint(fresh);
  const quiz = await buildQuiz(root, fresh, fingerprint, deps.buildMap ?? buildStructureMap);
  // The decision check (Task 13): only with new changes and a usable state. The line is printed last.
  const decisions = usable ? decisionCheck(await readDecisionFile(root), state.decisionLog) : undefined;
  // 7. The auto section.
  const now = deps.now();
  const at = now.toISOString();
  const summary: SyncSummary = {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    commit: head,
    uncommitted,
    files: fresh,
    omitted,
    exportsByPath: quiz.exportsByPath,
    questionCount: quiz.questions.length,
  };
  const project = await readExisting(root, PROJECT_PATH, MAX_PROJECT_BYTES);
  let previous: string[] = [];
  if (project?.type === "file") {
    const block = findBlock(project.content, AUTO_START, AUTO_END);
    if (block.state === "ok") previous = parseChangelog(block.body);
  }
  const body = renderAutoBody(summary, previous);
  if (options.dryRun === true) {
    deps.out(body.trimEnd());
    if (decisions?.line !== undefined) say(deps, decisions.line);
    say(deps, `dry run, ${quiz.questions.length} quiz ${quiz.questions.length === 1 ? "question" : "questions"}, nothing written`);
    return 0;
  }
  let added = 0;
  let removed = 0;
  for (const file of fresh) {
    if (!file.binary) {
      added += file.added;
      removed += file.deleted;
    }
  }
  const count = fresh.length + omitted;
  say(deps, `${count} changed ${count === 1 ? "file" : "files"} since the last sync (+${added} -${removed})`);
  // 8-9. Write PROJECT.md, then the state file.
  const ops: WriteOps = { ...REAL_WRITE_OPS, ...deps.fs };
  let writing = PROJECT_PATH;
  try {
    await updateProject(deps, root, project, body, ops);
    writing = STATE_PATH;
    await saveState(deps, root, ops, { read: { state, text: stateText, usable }, all, head, quiz, uncommitted, at, fingerprint, decisionLog: decisions?.next });
  } catch (error) {
    say(deps, `could not write ${writing}: ${errorCode(error)}`);
    return 1;
  }
  if (decisions?.line !== undefined) say(deps, decisions.line);
  return 0;
}
/** Writes the merged PROJECT.md, or prints why it was left alone. */
async function updateProject(deps: SyncDeps, root: string, project: ReadResult | undefined, body: string, ops: WriteOps): Promise<void> {
  if (project === undefined) return say(deps, "PROJECT.md not found; run seance init");
  if (project.type !== "file") return say(deps, "PROJECT.md skipped (not a regular UTF-8 file under 1 MB)");
  const merged = mergeAutoSections(project.content, body);
  if (merged.status === "missing") return say(deps, "PROJECT.md has no seance:auto section; run seance init");
  if (merged.status === "malformed") return say(deps, "PROJECT.md has a broken seance:auto section; fix the markers by hand");
  if (!merged.changed) return say(deps, "PROJECT.md unchanged");
  const outcome = await writeAtomic(root, PROJECT_PATH, merged.text, project.content, ops);
  say(deps, outcome === "written" ? "PROJECT.md updated" : "PROJECT.md skipped (changed during sync)");
}
/** What `saveState` needs: the state as it was read and the result of this sync. */
interface SaveInput {
  read: StateRead;
  all: ChangedFile[]; // the whole kept change set, for the snapshot
  head: string | null;
  quiz: MapResult;
  uncommitted: boolean;
  at: string;
  fingerprint: string;
  decisionLog?: DecisionLogState; // the new decision log record; undefined keeps the stored one (Task 13)
}
/** Checks the new state against the schema and writes it; returns false when the file changed since it was read. */
async function writeState(root: string, read: StateRead, next: SeanceState, ops: WriteOps): Promise<boolean> {
  if (!SeanceStateSchema.safeParse(next).success) throw Object.assign(new Error("new state is not valid"), { code: "INVALID_STATE" });
  return (await writeAtomic(root, STATE_PATH, serializeState(next), read.text, ops)) === "written";
}
/** Writes only `.seance/state.json`, with `lastSync` set to the current commit and no files (req 3.6). */
async function recordBaseline(deps: SyncDeps, root: string, read: StateRead, head: string | null, decisionLog?: DecisionLogState): Promise<number> {
  const next: SeanceState = { ...read.state, lastSync: { at: deps.now().toISOString(), commit: head, files: {} } };
  if (decisionLog !== undefined) next.decisionLog = decisionLog;
  try {
    const written = await writeState(root, read, next, { ...REAL_WRITE_OPS, ...deps.fs });
    say(deps, written ? "no changes yet; baseline recorded for the next sync" : `${STATE_PATH} skipped (changed during sync)`);
    return 0;
  } catch (error) {
    say(deps, `could not write ${STATE_PATH}: ${errorCode(error)}`);
    return 1;
  }
}
/** Writes `.seance/state.json` with the new last sync and, when there are questions, the new pending quiz. */
async function saveState(deps: SyncDeps, root: string, ops: WriteOps, input: SaveInput): Promise<void> {
  const { read, quiz } = input;
  if (!read.usable) {
    say(deps, `${STATE_PATH} is invalid; fix or delete it (quiz not saved)`);
    if (quiz.questions.length === 0) say(deps, "no JS or TS changes to quiz on");
    return;
  }
  const next: SeanceState = { ...read.state, lastSync: { at: input.at, commit: input.head, files: buildSnapshot(input.all) } };
  if (input.decisionLog !== undefined) next.decisionLog = input.decisionLog;
  if (quiz.questions.length > 0) {
    const pending: PendingQuiz = {
      id: `sync-${input.fingerprint.slice(8)}`,
      createdAt: input.at,
      commit: input.head,
      uncommitted: input.uncommitted,
      files: quiz.files,
      questions: quiz.questions,
    };
    next.pendingQuiz = pending;
  }
  if (!(await writeState(root, read, next, ops))) {
    say(deps, `${STATE_PATH} skipped (changed during sync)`);
  } else if (quiz.questions.length > 0) {
    say(deps, `${quiz.questions.length} quiz ${quiz.questions.length === 1 ? "question" : "questions"} saved; run seance quiz`);
  } else {
    say(deps, "no JS or TS changes to quiz on");
  }
}
