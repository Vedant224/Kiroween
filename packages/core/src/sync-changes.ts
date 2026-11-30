// Which files changed since the last `seance sync`: merge git's lists, drop what Seance writes itself,
// keep only files whose content differs from the last sync, and pick the JS/TS files for the structure map. Pure.
import type { NumstatEntry } from "./git-parse.js";
import { STATE_LIMITS, type SnapshotValue } from "./seance-state.js";
import { contentHash } from "./write-plan.js";
/** Most changed paths a sync keeps; the rest are counted as omitted. */
export const MAX_CHANGED_FILES = 200;
/** Most files that go into the structure map (same as `MAP_LIMITS.maxFiles`). */
export const MAX_MAP_FILES = 50;
/** A changed path as git reports it. Untracked files have no line counts. */
export interface RawChange {
  path: string;
  added: number;
  deleted: number;
  binary: boolean;
  untracked: boolean;
}
export type ChangeKind = "modified" | "new" | "deleted";
/** A change plus what the file is now (`snapshot`) and what happened to it (`kind`); both come from the CLI. */
export interface ChangedFile extends RawChange {
  kind: ChangeKind;
  snapshot: SnapshotValue;
}
const MAP_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
/**
 * Paths sync drops silently: PROJECT.md, everything under `.seance/` and `.kiro/seance/` (Seance's own generated files),
 * any path with a `node_modules/` folder (at the start or after a `/`), and names with CR, LF or U+FFFD.
 */
function isReservedPath(path: string): boolean {
  if (path === "PROJECT.md" || path === ".seance" || path.startsWith(".seance/") || path.startsWith(".kiro/seance/")) return true;
  if (path.startsWith("node_modules/") || path.includes("/node_modules/")) return true;
  return path.includes("\r") || path.includes("\n") || path.includes("\uFFFD");
}
/** A path the state file could not store (its schema allows `STATE_LIMITS.maxPathChars` characters). */
function isTooLong(path: string): boolean {
  return path.length > STATE_LIMITS.maxPathChars;
}
/** True for paths sync never reports: the reserved ones above and paths over 500 characters. */
export function isExcludedPath(path: string): boolean {
  return isReservedPath(path) || isTooLong(path);
}
/**
 * Joins tracked changes and untracked paths into one sorted list without duplicates (a tracked entry wins),
 * drops excluded paths and keeps the first 200. `omitted` counts the paths over the cap and the paths too long for the state file.
 */
export function mergeChangeLists(tracked: readonly NumstatEntry[], untracked: readonly string[]): { changes: RawChange[]; omitted: number } {
  const byPath = new Map<string, RawChange>();
  const tooLong = new Set<string>(); // counted as omitted, never kept
  for (const entry of tracked) {
    if (isReservedPath(entry.path) || byPath.has(entry.path)) continue;
    if (isTooLong(entry.path)) tooLong.add(entry.path);
    else byPath.set(entry.path, { ...entry, untracked: false });
  }
  for (const path of untracked) {
    if (isReservedPath(path) || byPath.has(path)) continue;
    if (isTooLong(path)) tooLong.add(path);
    else byPath.set(path, { path, added: 0, deleted: 0, binary: false, untracked: true });
  }
  const all = [...byPath.values()].sort((a, b) => compareText(a.path, b.path));
  return { changes: all.slice(0, MAX_CHANGED_FILES), omitted: Math.max(0, all.length - MAX_CHANGED_FILES) + tooLong.size };
}
/** Keeps, in order, the files whose snapshot value differs from the one stored at the last sync (all files when there is none). */
export function selectNewChanges(files: readonly ChangedFile[], last: Readonly<Record<string, SnapshotValue>> | undefined): ChangedFile[] {
  if (last === undefined) return [...files];
  // Object.hasOwn: a path like `constructor` must not read from the prototype.
  return files.filter((file) => !Object.hasOwn(last, file.path) || last[file.path] !== file.snapshot);
}
/** The snapshot to store: one value per given file. */
export function buildSnapshot(files: readonly ChangedFile[]): Record<string, SnapshotValue> {
  const snapshot: Record<string, SnapshotValue> = Object.create(null) as Record<string, SnapshotValue>;
  for (const file of files) snapshot[file.path] = file.snapshot;
  return { ...snapshot };
}
/** A short hash of what changed (`fnv1a32:` + 8 hex digits). The same files with the same content give the same text. */
export function changeFingerprint(files: readonly ChangedFile[]): string {
  const lines = files.map((file) => `${file.path}\t${file.snapshot}\n`).sort(compareText);
  return contentHash(lines.join(""));
}
/** Paths that go into the structure map: existing JS/TS files, sorted, at most 50. */
export function pickMapFiles(files: readonly ChangedFile[]): string[] {
  const paths = files
    .filter((file) => file.kind !== "deleted")
    .map((file) => file.path)
    .filter((path) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      const dot = name.lastIndexOf(".");
      return dot !== -1 && MAP_EXTENSIONS.has(name.slice(dot).toLowerCase());
    });
  return paths.sort(compareText).slice(0, MAX_MAP_FILES);
}
