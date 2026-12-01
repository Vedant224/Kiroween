// Decides what `seance init` may do with each file: hash the content, compare it with the manifest,
// and pick create / update / unchanged / skip. `planInit` does that for every rendered unit and builds the new manifest.
// Pure: the CLI reads the files and does the writing.
import type { RenderedUnit } from "./init-templates.js";
import { AUTO_END, AUTO_START, RULES_END, RULES_START, appendBlock, findBlock, replaceBlockBody } from "./markers.js";
import { MAX_MANIFEST_RECORDS, TEMPLATE_VERSION, type Manifest, type ManifestRecord } from "./seance-config.js";
import { fnv1a32 } from "./structural-questions.js";

/**
 * Makes two copies of the same text compare equal: drops leading BOMs and turns every run of CRs
 * before a line feed (CRLF, and odd cases like CR CR LF) into one LF.
 * A Windows checkout with `core.autocrlf` therefore does not count as an edit, and normalising twice
 * gives the same text as normalising once.
 */
export function normaliseForHash(text: string): string {
  return text.replace(/^\uFEFF+/, "").replace(/\r+\n/g, "\n");
}

/** `fnv1a32:` followed by 8 hex digits of the hash of the normalised text. Not a security control. */
export function contentHash(text: string): string {
  return `fnv1a32:${fnv1a32(normaliseForHash(text)).toString(16).padStart(8, "0")}`;
}

export type FileAction = "create" | "update" | "unchanged" | "skip-edited" | "skip-foreign";

/** What is on disk at a path. `other` is a symlink, a folder, or a file too large to read. A missing path is `undefined`. */
export type Existing = { type: "file"; content: string } | { type: "other" };

/**
 * Chooses the action for one managed file.
 * - nothing there: create
 * - a symlink, folder or huge file, or a file the manifest has no record of: skip-foreign
 * - the content no longer matches the recorded hash (the user edited it): skip-edited
 * - the content matches the record: update if the new content differs, else unchanged
 */
export function decideFileWrite(
  existing: Existing | undefined,
  record: ManifestRecord | undefined,
  newContent: string,
): FileAction {
  if (existing === undefined) return "create";
  if (existing.type === "other" || record === undefined) return "skip-foreign";
  if (contentHash(existing.content) !== record.hash) return "skip-edited";
  return normaliseForHash(newContent) === normaliseForHash(existing.content) ? "unchanged" : "update";
}

export type PlanAction = FileAction | "append-markers" | "append-rules" | "skip-broken-markers";

/** One step of the plan. `content` is the full new text of the file, only for create, update and the two appends. */
export interface PlannedWrite {
  path: string;
  action: PlanAction;
  content?: string;
  record?: ManifestRecord; // the new manifest record, for a tracked file or block that is created or updated
}

export interface InitPlan {
  writes: PlannedWrite[]; // in the order of the units; the manifest is the last one
  manifest: Manifest;
  warnings: string[];
}

export const MANIFEST_PATH = ".seance/manifest.json";
const RULES_KEY = "AGENTS.md#rules";

function newRecord(kind: "file" | "block", template: string, content: string): ManifestRecord {
  return { kind, hash: contentHash(content), template, templateVersion: TEMPLATE_VERSION };
}

/** The line ending a file uses: CRLF when it has any CRLF, else LF. */
function lineEnding(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** The action for a file that Seance keeps no record of (config, manifest): write it when it differs. */
function decideDataWrite(existing: Existing | undefined, newContent: string): "create" | "update" | "unchanged" | "skip-foreign" {
  if (existing === undefined) return "create";
  if (existing.type === "other") return "skip-foreign";
  return normaliseForHash(existing.content) === normaliseForHash(newContent) ? "unchanged" : "update";
}

/**
 * Plans every write of `seance init` without touching a disk.
 * - `file` units: `decideFileWrite` against the manifest record.
 * - the AGENTS.md `block`: a missing file is created, missing markers are appended, one block is judged by its body alone.
 * - `PROJECT.md`: created when missing, markers appended when absent, never rewritten (`seance sync` owns its content).
 * - the config: written when it differs.
 * The new manifest has a record for everything created or updated, keeps the earlier record of what is unchanged or
 * edited, and drops the record of a path that is not Seance's. It is the last planned write.
 */
export function planInit(units: RenderedUnit[], existing: ReadonlyMap<string, Existing>, manifest: Manifest): InitPlan {
  const writes: PlannedWrite[] = [];
  const warnings: string[] = [];
  const records: Record<string, ManifestRecord> = { ...manifest.records };

  for (const unit of units) {
    const found = existing.get(unit.path);

    if (unit.kind === "file") {
      const action = decideFileWrite(found, records[unit.path], unit.content);
      if (action === "create" || action === "update") {
        const record = newRecord("file", unit.template, unit.content);
        records[unit.path] = record;
        writes.push({ path: unit.path, action, content: unit.content, record });
      } else {
        if (action === "skip-foreign") delete records[unit.path];
        writes.push({ path: unit.path, action });
      }
    } else if (unit.kind === "block") {
      // The block is hashed as findBlock sees it: the text between the markers, which starts with a line break.
      const blockText = `\n${unit.body}`;
      if (found === undefined) {
        const record = newRecord("block", unit.template, blockText);
        records[RULES_KEY] = record;
        writes.push({ path: unit.path, action: "create", content: unit.newFile, record });
      } else if (found.type === "other") {
        delete records[RULES_KEY];
        writes.push({ path: unit.path, action: "skip-foreign" });
      } else {
        const block = findBlock(found.content, RULES_START, RULES_END);
        if (block.state === "missing") {
          const record = newRecord("block", unit.template, blockText);
          records[RULES_KEY] = record;
          writes.push({ path: unit.path, action: "append-rules", content: appendBlock(found.content, RULES_START, RULES_END, unit.body), record });
        } else if (block.state === "malformed") {
          warnings.push("AGENTS.md has a broken seance:rules block; fix the markers by hand");
          writes.push({ path: unit.path, action: "skip-broken-markers" });
        } else {
          const action = decideFileWrite({ type: "file", content: block.body }, records[RULES_KEY], blockText);
          if (action === "update") {
            const record = newRecord("block", unit.template, blockText);
            records[RULES_KEY] = record;
            const body = blockText.replaceAll("\n", lineEnding(found.content));
            writes.push({ path: unit.path, action, content: replaceBlockBody(found.content, RULES_START, RULES_END, body), record });
          } else {
            if (action === "skip-foreign") delete records[RULES_KEY];
            writes.push({ path: unit.path, action });
          }
        }
      }
    } else if (unit.kind === "create-only") {
      if (found === undefined) {
        writes.push({ path: unit.path, action: "create", content: unit.content });
      } else if (found.type === "other") {
        writes.push({ path: unit.path, action: "skip-foreign" });
      } else if (unit.path === "DECISIONS.md") {
        writes.push({ path: unit.path, action: "unchanged" }); // agents edit it after every task, so init never writes it again
      } else {
        const section = findBlock(found.content, AUTO_START, AUTO_END);
        if (section.state === "missing") {
          writes.push({ path: unit.path, action: "append-markers", content: appendBlock(found.content, AUTO_START, AUTO_END, unit.autoBody) });
        } else if (section.state === "malformed") {
          warnings.push("PROJECT.md has a broken seance:auto section; fix the markers by hand");
          writes.push({ path: unit.path, action: "skip-broken-markers" });
        } else {
          writes.push({ path: unit.path, action: "unchanged" });
        }
      }
    } else {
      const action = decideDataWrite(found, unit.content);
      writes.push(action === "create" || action === "update" ? { path: unit.path, action, content: unit.content } : { path: unit.path, action });
    }
  }

  const newManifest = buildManifest(records, units);
  const manifestContent = JSON.stringify(newManifest, null, 2) + "\n";
  const manifestAction = decideDataWrite(existing.get(MANIFEST_PATH), manifestContent);
  writes.push(
    manifestAction === "create" || manifestAction === "update"
      ? { path: MANIFEST_PATH, action: manifestAction, content: manifestContent }
      : { path: MANIFEST_PATH, action: manifestAction },
  );
  return { writes, manifest: newManifest, warnings };
}

/** Sorts the records by key, and trims records of paths this run does not render if there are more than the schema allows. */
function buildManifest(records: Record<string, ManifestRecord>, units: RenderedUnit[]): Manifest {
  const rendered = new Set(units.flatMap((unit) => (unit.kind === "block" ? [RULES_KEY] : [unit.path])));
  const keys = Object.keys(records).sort();
  const kept = new Set(keys);
  // Only a hand-edited manifest can get here: drop the records of other paths first, last keys first.
  for (const key of [...keys].reverse()) {
    if (kept.size <= MAX_MANIFEST_RECORDS) break;
    if (!rendered.has(key)) kept.delete(key);
  }
  // fromEntries (not `sorted[key] = ...`) so a hand-written key like "__proto__" stays an ordinary key.
  const entries = keys.flatMap((key) => {
    const record = records[key];
    return kept.has(key) && record !== undefined ? [[key, record] as const] : [];
  });
  return { schemaVersion: 1, records: Object.fromEntries(entries) };
}
