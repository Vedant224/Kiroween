// The map summary `seance quiz` prints before the first question: what the structure map found, in a few plain lines (Task 7, req 2.4).
// Pure. Every line is passed through `toPlainText`, because file and function names come from the user's code.
import type { FileEntry, StructureMap } from "./structure-map.js";
import { toPlainText } from "./terminal-text.js";

/** Most file lines in the summary; the rest are counted in an `and N more files` line. */
export const MAX_SUMMARY_FILES = 10;
const MAX_LINE_CHARS = 300;
const MAX_NAMES = 6;
const MAX_SOURCES = 4;

/** The export names of a file: ES names except `*`, then CommonJS names, without duplicates. */
function exportNames(file: FileEntry): string[] {
  const names = file.exports.map((entry) => entry.name).filter((name) => name !== "*");
  return [...new Set([...names, ...file.commonjsExports])];
}

/** `a, b, c +2 more` for a long list. */
function listWithMore(items: readonly string[], max: number): string {
  const shown = items.slice(0, max).join(", ");
  return items.length > max ? `${shown} +${items.length - max} more` : shown;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function fileLine(file: FileEntry): string {
  if (!file.parsed) return `  ${file.path}: not parsed (${file.language})`;
  const names = exportNames(file);
  const sources = [...new Set(file.imports.map((entry) => entry.source))];
  const exportsText = names.length === 0 ? "no exports" : `exports ${listWithMore(names, MAX_NAMES)}`;
  return sources.length === 0 ? `  ${file.path}: ${exportsText}` : `  ${file.path}: ${exportsText}; imports ${listWithMore(sources, MAX_SOURCES)}`;
}

/** The summary lines: one header, at most 10 file lines (map order) and an `and N more files` line. */
export function formatMapSummary(map: StructureMap): string[] {
  const files = map.files;
  let exportCount = 0;
  let functionCount = 0;
  let classCount = 0;
  for (const file of files) {
    exportCount += exportNames(file).length;
    functionCount += file.functions.length + file.classes.reduce((sum, entry) => sum + entry.methods.length, 0);
    classCount += file.classes.length;
  }
  const parsed = files.filter((file) => file.parsed).length;
  const lines = [
    `Structure map: ${files.length} ${plural(files.length, "file", "files")} (${parsed} parsed), ${exportCount} ${plural(exportCount, "export", "exports")}, ${functionCount} ${plural(functionCount, "function", "functions")}, ${classCount} ${plural(classCount, "class", "classes")}`,
    ...files.slice(0, MAX_SUMMARY_FILES).map(fileLine),
  ];
  if (files.length > MAX_SUMMARY_FILES) {
    const rest = files.length - MAX_SUMMARY_FILES;
    lines.push(`  and ${rest} more ${plural(rest, "file", "files")}`);
  }
  return lines.map((line) => toPlainText(line, { maxChars: MAX_LINE_CHARS }));
}
