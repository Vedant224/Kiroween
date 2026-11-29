// File-system helpers of `seance init`: read what is in the target folder (strict UTF-8, no symlinked parent folders),
// write one file safely (temporary file, parent and target re-checks, rename) and apply a whole plan, manifest last.
// The only I/O of init besides prompts.
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { MANIFEST_PATH } from "@seance/core";
import type { Existing, InitPlan, Manifest, PlanAction, PlannedWrite } from "@seance/core";

/** Why a path counts as `other`: it is skipped as foreign and never touched. */
export type OtherReason = "not-utf8" | "too-large" | "not-a-file" | "unsafe-path" | "unreadable";

/** What `readExisting` found. It is assignable to core's `Existing` (the plan ignores `why`); `why` is only for messages. */
export type ReadResult = { type: "file"; content: string } | { type: "other"; why: OtherReason };

/** The four file operations of a write. Tests replace some of them to make a write fail at a chosen step. */
export interface WriteOps {
  mkdir(path: string): Promise<void>; // creates the folder and its parents
  writeFile(path: string, content: string): Promise<void>; // creates a new file, fails if it exists
  rename(from: string, to: string): Promise<void>;
  rm(path: string): Promise<void>; // no error when the file is already gone
}

export const REAL_WRITE_OPS: WriteOps = {
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  writeFile: (path, content) => writeFile(path, content, { encoding: "utf8", flag: "wx" }),
  rename,
  rm: (path) => rm(path, { force: true }),
};

// Strict decoder: invalid bytes throw instead of becoming U+FFFD. ignoreBOM keeps a leading BOM in the text.
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The text of the bytes, or undefined when they are not valid UTF-8. */
function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return UTF8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** The error code of a failed file operation (`ENOENT`, `UNSAFE_PATH`...), never a stack. */
export function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "UNKNOWN";
}

/** The real path of the target folder, resolved once; every later path is built under it. */
export function resolveRoot(dir: string): Promise<string> {
  return realpath(dir);
}

/** The absolute path of a POSIX path under the root. */
function absolutePath(fsRoot: string, relPath: string): string {
  return join(fsRoot, ...relPath.split("/"));
}

/**
 * Looks at every parent folder of `relPath` below the root, outermost first.
 * "ok": all exist as real folders. "absent": one is missing, so nothing below it exists.
 * "unsafe": one is a symlink or junction, exists but is not a folder, or cannot be read.
 */
export async function checkParents(fsRoot: string, relPath: string): Promise<"ok" | "absent" | "unsafe"> {
  let current = fsRoot;
  for (const part of relPath.split("/").slice(0, -1)) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) return "unsafe";
    } catch (error) {
      return errorCode(error) === "ENOENT" ? "absent" : "unsafe";
    }
  }
  return "ok";
}

/**
 * What is at `relPath` (a POSIX path under the root): nothing (undefined), a regular UTF-8 file up to `maxBytes`,
 * or `other` (symlink, folder, too large, not UTF-8, unreadable, or below a symlink or a file).
 */
export async function readExisting(fsRoot: string, relPath: string, maxBytes: number): Promise<ReadResult | undefined> {
  const parents = await checkParents(fsRoot, relPath);
  if (parents === "absent") return undefined;
  if (parents === "unsafe") return { type: "other", why: "unsafe-path" };
  const full = absolutePath(fsRoot, relPath);
  let info;
  try {
    info = await lstat(full);
  } catch (error) {
    return errorCode(error) === "ENOENT" ? undefined : { type: "other", why: "unreadable" };
  }
  if (!info.isFile()) return { type: "other", why: "not-a-file" };
  if (info.size > maxBytes) return { type: "other", why: "too-large" };
  try {
    const content = decodeUtf8(await readFile(full));
    return content === undefined ? { type: "other", why: "not-utf8" } : { type: "file", content };
  } catch {
    return { type: "other", why: "unreadable" };
  }
}

/** True when the target is still what the plan was made from: absent when `expected` is undefined, else a file with that text. */
async function targetUnchanged(full: string, expected: string | undefined): Promise<boolean> {
  let info;
  try {
    info = await lstat(full);
  } catch (error) {
    return errorCode(error) === "ENOENT" && expected === undefined;
  }
  if (expected === undefined || !info.isFile() || info.size !== Buffer.byteLength(expected)) return false;
  try {
    return decodeUtf8(await readFile(full)) === expected;
  } catch {
    return false;
  }
}

/** Throws a coded error when a parent folder is unsafe (or, with `mustExist`, missing). */
async function requireSafeParents(fsRoot: string, relPath: string, mustExist: boolean): Promise<void> {
  const state = await checkParents(fsRoot, relPath);
  if (state === "unsafe" || (mustExist && state === "absent")) {
    throw Object.assign(new Error(`${relPath}: a parent folder is a symlink, a junction or not a folder`), { code: "UNSAFE_PATH" });
  }
}

let tempCounter = 0;

/**
 * Writes `content` to `relPath` through a temporary file in the same folder and a rename, so a crash never leaves half a file.
 * Checks the parent folders before the `mkdir` and again before the rename, and checks that the target is still what the
 * plan was made from (`expected`: undefined = absent, a string = that exact text). Returns "changed" without writing when it
 * is not. The temporary file is removed on every failure. Throws on a write error or an unsafe path.
 */
export async function writeAtomic(
  fsRoot: string,
  relPath: string,
  content: string,
  expected: string | undefined,
  ops: WriteOps = REAL_WRITE_OPS,
): Promise<"written" | "changed"> {
  const full = absolutePath(fsRoot, relPath);
  await requireSafeParents(fsRoot, relPath, false);
  await ops.mkdir(dirname(full));
  await requireSafeParents(fsRoot, relPath, true); // the folders now exist: check they are still real folders
  tempCounter += 1;
  const temp = `${full}.seance-tmp-${process.pid}-${tempCounter}`;
  try {
    await ops.writeFile(temp, content);
    await requireSafeParents(fsRoot, relPath, true);
    if (!(await targetUnchanged(full, expected))) {
      await ops.rm(temp);
      return "changed";
    }
    await ops.rename(temp, full);
    return "written";
  } catch (error) {
    await ops.rm(temp).catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Applying a plan

const RULES_KEY = "AGENTS.md#rules";
const CHANGED_LABEL = "skipped (changed during init)";

/** True for a planned write that puts text on disk. */
function isWrite(write: PlannedWrite): write is PlannedWrite & { content: string } {
  const writes: PlanAction[] = ["create", "update", "append-markers", "append-rules"];
  return writes.includes(write.action) && write.content !== undefined;
}

/** The text a path had when the plan was made (undefined: it was absent), so the write can check it did not change. */
function textBefore(existing: ReadonlyMap<string, Existing>, path: string): string | undefined {
  const found = existing.get(path);
  return found?.type === "file" ? found.content : undefined;
}

/**
 * The manifest text after the writes that happened: the planned manifest, with the earlier record (or none) put back
 * for every write that has a record and did not happen (failed, never reached, or changed during init) (9.3, 5.11).
 */
function manifestAfter(before: Manifest, plan: InitPlan, written: ReadonlySet<PlannedWrite>): string {
  const records = { ...plan.manifest.records };
  for (const write of plan.writes) {
    if (write.record === undefined || written.has(write)) continue;
    const key = write.path === "AGENTS.md" ? RULES_KEY : write.path;
    const earlier = before.records[key];
    if (earlier === undefined) delete records[key];
    else records[key] = earlier;
  }
  const sorted = Object.fromEntries(Object.entries(records).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return JSON.stringify({ schemaVersion: 1, records: sorted }, null, 2) + "\n";
}

/** What `applyPlan` did: a label for every write that was skipped at the last moment, and whether a write failed. */
export interface ApplyResult {
  labels: Map<PlannedWrite, string>;
  failed: boolean;
}

/**
 * Writes every planned write in order, the manifest last. A target that changed since it was read is skipped and labelled.
 * On a write error: prints the path and error code through `out`, saves a partial manifest and reports `failed`.
 */
export async function applyPlan(
  fsRoot: string,
  plan: InitPlan,
  existing: ReadonlyMap<string, Existing>,
  before: Manifest,
  out: (line: string) => void,
  overrides?: Partial<WriteOps>,
): Promise<ApplyResult> {
  const ops: WriteOps = { ...REAL_WRITE_OPS, ...overrides };
  const written = new Set<PlannedWrite>();
  const labels = new Map<PlannedWrite, string>();
  for (const write of plan.writes) {
    if (!isWrite(write)) continue;
    const isManifest = write.path === MANIFEST_PATH;
    const content = isManifest ? manifestAfter(before, plan, written) : write.content;
    try {
      const outcome = await writeAtomic(fsRoot, write.path, content, textBefore(existing, write.path), ops);
      if (outcome === "written") written.add(write);
      else labels.set(write, CHANGED_LABEL);
    } catch (error) {
      out(`could not write ${write.path}: ${errorCode(error)}`);
      if (!isManifest) await writePartialManifest(fsRoot, plan, existing, before, written, ops, out);
      return { labels, failed: true };
    }
  }
  return { labels, failed: false };
}

/**
 * After a failed write: save a manifest that has a record for every file written so far and the earlier record
 * for every file not written (9.3). It goes through the same checks as every write, and is not written over a manifest
 * path that is a symlink or not a regular file (5.9). Failure to save it is reported but does not change the exit code.
 */
async function writePartialManifest(
  fsRoot: string,
  plan: InitPlan,
  existing: ReadonlyMap<string, Existing>,
  before: Manifest,
  written: ReadonlySet<PlannedWrite>,
  ops: WriteOps,
  out: (line: string) => void,
): Promise<void> {
  if (existing.get(MANIFEST_PATH)?.type === "other") return;
  try {
    await writeAtomic(fsRoot, MANIFEST_PATH, manifestAfter(before, plan, written), textBefore(existing, MANIFEST_PATH), ops);
  } catch (error) {
    out(`could not write ${MANIFEST_PATH}: ${errorCode(error)}`);
  }
}
