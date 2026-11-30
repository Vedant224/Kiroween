// Finds what a question is about: the map file and, when possible, the function, class or method inside it.
// The "Grounded in" box and the map screen both use it. Pure; anchor ids come from a hash, never from raw names.
import { fnv1a32, normalisePath } from "@seance/core";
import type { FileEntry, QuizItem, StructureMap } from "@seance/core";

export interface TargetEntry {
  kind: "function" | "class" | "method";
  name: string;
  /** The class a method belongs to. */
  className?: string;
  line: number;
  anchorId: string;
}

export interface QuestionTarget {
  path: string;
  anchorId: string;
  entry?: TargetEntry;
}

/** A DOM id for a file (no `key`) or for one of its entries (`function:name`, `class:Name`, `method:Class.name`). */
export function entryAnchorId(path: string, key?: string): string {
  return `map-${fnv1a32(`${path}\n${key ?? ""}`).toString(16).padStart(8, "0")}`;
}

/** Every function, class and method of a file, functions first, then classes, then methods, each in map order. */
function declarations(file: FileEntry): TargetEntry[] {
  const found: TargetEntry[] = [];
  for (const fn of file.functions) {
    found.push({ kind: "function", name: fn.name, line: fn.line, anchorId: entryAnchorId(file.path, `function:${fn.name}`) });
  }
  for (const cls of file.classes) {
    found.push({ kind: "class", name: cls.name, line: cls.line, anchorId: entryAnchorId(file.path, `class:${cls.name}`) });
  }
  for (const cls of file.classes) {
    for (const method of cls.methods) {
      found.push({ kind: "method", name: method.name, className: cls.name, line: method.line, anchorId: entryAnchorId(file.path, `method:${cls.name}.${method.name}`) });
    }
  }
  return found;
}

/** The last declaration that starts on or before `line`; the first one in the list wins a tie. */
function byLine(entries: readonly TargetEntry[], line: number): TargetEntry | undefined {
  let best: TargetEntry | undefined;
  for (const entry of entries) {
    if (entry.line <= line && (best === undefined || entry.line > best.line)) best = entry;
  }
  return best;
}

/** The first backticked word of the prompt that names a function, a class, `Class.method` or a method. */
function byPrompt(entries: readonly TargetEntry[], prompt: string): TargetEntry | undefined {
  for (const match of prompt.matchAll(/`([^`]+)`/g)) {
    const word = match[1] ?? "";
    const found =
      entries.find((entry) => entry.kind === "function" && entry.name === word) ??
      entries.find((entry) => entry.kind === "class" && entry.name === word) ??
      entries.find((entry) => entry.kind === "method" && `${entry.className}.${entry.name}` === word) ??
      entries.find((entry) => entry.kind === "method" && entry.name === word);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The target of a question, or undefined when its source is not a file of the map. Never throws. */
export function questionTarget(item: QuizItem, map: StructureMap): QuestionTarget | undefined {
  const sourcePath = item.source?.path;
  if (typeof sourcePath !== "string") return undefined;
  const path = normalisePath(sourcePath);
  const file = map.files.find((candidate) => candidate.path === path);
  if (file === undefined) return undefined;

  const entries = declarations(file);
  const line = item.source?.line;
  const hasLine = typeof line === "number" && Number.isInteger(line) && line >= 1;
  const entry = (hasLine ? byLine(entries, line) : undefined) ?? byPrompt(entries, item.prompt);
  const target: QuestionTarget = { path, anchorId: entryAnchorId(path) };
  if (entry !== undefined) target.entry = entry;
  return target;
}

/** Plain facts about the target for the "Grounded in" box, read from the map entry (raw text: show it with displayText). */
export function targetDetails(target: QuestionTarget, map: StructureMap): string[] {
  const file = map.files.find((candidate) => candidate.path === target.path);
  if (file === undefined) return [];
  const entry = target.entry;
  const calls = (names: readonly string[]): string[] => (names.length === 0 ? [] : [`calls: ${names.slice(0, 8).join(", ")}`]);
  const params = (count: number, isAsync: boolean): string => `${count} ${count === 1 ? "parameter" : "parameters"}${isAsync ? ", async" : ""}`;

  if (entry === undefined) {
    const names = [...new Set([...file.exports.map((e) => e.name), ...file.commonjsExports])].slice(0, 8);
    return names.length === 0 ? [] : [`exports: ${names.join(", ")}`];
  }
  if (entry.kind === "function") {
    const fn = file.functions.find((candidate) => candidate.name === entry.name && candidate.line === entry.line);
    return [`function ${entry.name}, line ${entry.line}`, ...(fn === undefined ? [] : [`${params(fn.params, fn.async)}${fn.exported ? ", exported" : ""}`, ...calls(fn.calls)])];
  }
  if (entry.kind === "class") {
    const cls = file.classes.find((candidate) => candidate.name === entry.name && candidate.line === entry.line);
    const methods = cls === undefined ? [] : cls.methods.map((method) => method.name).slice(0, 8);
    return [`class ${entry.name}, line ${entry.line}`, ...(methods.length === 0 ? [] : [`methods: ${methods.join(", ")}`])];
  }
  const cls = file.classes.find((candidate) => candidate.name === entry.className);
  const method = cls?.methods.find((candidate) => candidate.name === entry.name && candidate.line === entry.line);
  return [`method ${entry.className ?? ""}.${entry.name}, line ${entry.line}`, ...(method === undefined ? [] : [params(method.params, method.async), ...calls(method.calls)])];
}
