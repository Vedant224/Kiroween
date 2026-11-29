// Types and zod schemas for the files `seance init` keeps in `.seance/`: the manifest (what Seance wrote)
// and the config (the answers and settings). Pure: no file access.
import { z } from "zod";
import { DEFAULT_PASS_MARK, type GateMode } from "./gate.js";
import { InitAnswersSchema, type InitAnswers } from "./init-checklist.js";

/** Bumped when a generated file's template changes in a way users should get on a re-run. */
export const TEMPLATE_VERSION = 1;

/** Most records a manifest may hold; a manifest with more is not ours (`planInit` never writes more). */
export const MAX_MANIFEST_RECORDS = 50;

/** One tracked file (or the AGENTS.md rules block): the hash of the content Seance last wrote. */
export interface ManifestRecord {
  kind: "file" | "block";
  hash: string; // "fnv1a32:" + 8 hex digits
  template: string;
  templateVersion: number;
}

/** `.seance/manifest.json`. Keys are POSIX paths; the AGENTS.md block uses the key "AGENTS.md#rules". */
export interface Manifest {
  schemaVersion: 1;
  records: Record<string, ManifestRecord>;
}

const recordSchema = z.object({
  kind: z.enum(["file", "block"]),
  hash: z.string().regex(/^fnv1a32:[0-9a-f]{8}$/),
  template: z.string().min(1).max(60),
  templateVersion: z.int().min(1).max(1_000_000),
});

/** Checks a parsed `.seance/manifest.json`: version 1, at most 50 records, short keys, well-formed hashes. */
export const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  records: z.record(z.string().min(1).max(200), recordSchema).refine(
    (records) => Object.keys(records).length <= MAX_MANIFEST_RECORDS,
    { message: `at most ${MAX_MANIFEST_RECORDS} records` },
  ),
});

/** Which rule files `init` writes: Kiro files (`.kiro/`) and/or a rules block in AGENTS.md. */
export type Target = "kiro" | "agents-md";

/** What the user chose besides the answers. `version` is the `@seance/cli` version, kept in `createdWith`. */
export interface InitSettings {
  targets: Target[];
  gateMode: GateMode;
  version: string;
}

/** `.seance/config.json`. Keys this version does not know are kept when the file is read and written again. */
export interface SeanceConfig {
  schemaVersion: 1;
  answers: InitAnswers;
  targets: Target[];
  gate: { mode: GateMode; passMark: number };
  dependencyGuard: { allow: string[] };
  createdWith: string;
}

/** Most package names a user can allow, and the longest npm package name. */
const MAX_ALLOWED_PACKAGES = 200;
const MAX_PACKAGE_NAME_LENGTH = 214;

// `looseObject` keeps unknown keys instead of dropping them, so a hand-edited file survives a re-run (req 3.4).
export const SeanceConfigSchema = z.looseObject({
  schemaVersion: z.literal(1),
  answers: InitAnswersSchema,
  targets: z.array(z.enum(["kiro", "agents-md"])).min(1).max(2),
  gate: z.looseObject({
    mode: z.enum(["off", "soft", "strict"]),
    passMark: z.number().min(0).max(1).default(DEFAULT_PASS_MARK),
  }),
  dependencyGuard: z
    .looseObject({ allow: z.array(z.string().min(1).max(MAX_PACKAGE_NAME_LENGTH)).max(MAX_ALLOWED_PACKAGES).default([]) })
    .default({ allow: [] }),
  createdWith: z.string().min(1).max(60),
});

/** Where the first problem of a failed parse is, like `gate.mode`, for the `.seance/config.json is invalid: <path>` message. */
export function firstIssuePath(error: z.ZodError): string {
  const path = error.issues[0]?.path ?? [];
  return path.length === 0 ? "(root)" : path.map(String).join(".");
}
