// File access of `seance quiz` and `seance review`: read `.seance/state.json` and the gate settings from `.seance/config.json`,
// and save the new state with one merge retry when the file changed meanwhile. Reads and writes go through init-fs.ts.
import {
  DECISIONS_PATH,
  DECISION_LIMITS,
  DEFAULT_PASS_MARK,
  STATE_LIMITS,
  STATE_PATH,
  SeanceConfigSchema,
  SeanceStateSchema,
  emptyState,
  firstIssuePath,
  hasChoice,
  latestDecision,
  parseDecisionLog,
  serializeState,
} from "@seance/core";
import type { DecisionEntry, GateMode, SeanceState } from "@seance/core";
import { REAL_WRITE_OPS, readExisting, writeAtomic, type WriteOps } from "./init-fs.js";

const CONFIG_PATH = ".seance/config.json";
const MAX_CONFIG_BYTES = 65_536;

export type StateRead = { ok: true; state: SeanceState; text: string | undefined } | { ok: false };

/** The state file: a missing file is an empty state; anything unreadable, too large, not JSON or not matching the schema is `ok: false`. */
export async function readState(root: string): Promise<StateRead> {
  const found = await readExisting(root, STATE_PATH, STATE_LIMITS.maxBytes);
  if (found === undefined) return { ok: true, state: emptyState(), text: undefined };
  if (found.type !== "file") return { ok: false };
  try {
    const parsed = SeanceStateSchema.safeParse(JSON.parse(found.content));
    return parsed.success ? { ok: true, state: parsed.data as SeanceState, text: found.content } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * The latest DECISIONS.md entry, only when it has Chose and Why. Missing, not a regular UTF-8 file, over 256 KB or without a
 * usable entry gives undefined. Never throws (Task 13, req 11.1 and 11.2).
 */
export async function readDecision(root: string): Promise<DecisionEntry | undefined> {
  try {
    const found = await readExisting(root, DECISIONS_PATH, DECISION_LIMITS.maxFileBytes);
    if (found?.type !== "file") return undefined;
    const entry = latestDecision(parseDecisionLog(found.content));
    return entry !== undefined && hasChoice(entry) ? entry : undefined;
  } catch {
    return undefined;
  }
}
/** The gate from the config file. Missing: soft 0.7 silently. Invalid: soft 0.7 and a warning line. */
export async function readGate(root: string): Promise<{ mode: GateMode; passMark: number; warning?: string }> {
  const fallback = { mode: "soft" as const, passMark: DEFAULT_PASS_MARK };
  const found = await readExisting(root, CONFIG_PATH, MAX_CONFIG_BYTES);
  if (found === undefined) return fallback;
  const invalid = (where: string) => ({ ...fallback, warning: `${CONFIG_PATH} is invalid (${where}); using gate soft` });
  if (found.type !== "file") return invalid("not a regular UTF-8 file");
  let json: unknown;
  try {
    json = JSON.parse(found.content);
  } catch {
    return invalid("not JSON");
  }
  const parsed = SeanceConfigSchema.safeParse(json);
  if (!parsed.success) return invalid(firstIssuePath(parsed.error));
  return { mode: parsed.data.gate.mode, passMark: parsed.data.gate.passMark };
}

/** Checks a new state against the schema and writes it. `written`, or `changed` when the file is not what was read. */
async function writeChecked(root: string, text: string | undefined, next: SeanceState, ops: WriteOps): Promise<"written" | "changed"> {
  if (!SeanceStateSchema.safeParse(next).success) throw Object.assign(new Error("new state is not valid"), { code: "INVALID_STATE" });
  const serialized = serializeState(next);
  // The next read refuses a file over the limit, so do not write one (changed after review).
  if (Buffer.byteLength(serialized) > STATE_LIMITS.maxBytes) throw Object.assign(new Error("new state is too large"), { code: "STATE_TOO_LARGE" });
  return writeAtomic(root, STATE_PATH, serialized, text, ops);
}

/**
 * Applies `apply` to the state that was read and writes the result. When the file changed since it was read, reads it again,
 * applies the same change once more and writes again; a second change, or an invalid file, gives `conflict`.
 * A write error throws (the caller prints the code); no temporary file is left behind.
 */
export async function saveWithRetry(
  root: string,
  read: StateRead & { ok: true },
  apply: (state: SeanceState) => SeanceState,
  ops: Partial<WriteOps> = {},
): Promise<"written" | "conflict"> {
  const writeOps: WriteOps = { ...REAL_WRITE_OPS, ...ops };
  if ((await writeChecked(root, read.text, apply(read.state), writeOps)) === "written") return "written";
  const again = await readState(root);
  if (!again.ok) return "conflict";
  return (await writeChecked(root, again.text, apply(again.state), writeOps)) === "written" ? "written" : "conflict";
}
