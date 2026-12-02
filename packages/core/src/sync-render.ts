// Text of the PROJECT.md auto section written by `seance sync`: the latest change table and the changelog lines.
// Pure: the CLI passes the date, time, commit and file data in. Every path and name is cleaned before it goes into the text.
import type { ChangedFile } from "./sync-changes.js";
export const MAX_TABLE_ROWS = 20;
export const MAX_CHANGELOG = 10;
export const MAX_ENTRY_CHARS = 300;
/** A changelog line as `formatChangelogEntry` writes it. Other lines of the section are not read back. */
export const ENTRY_PATTERN = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}, \S.*$/;
const MAX_INLINE_CHARS = 200;
const MAX_EXPORTS_SHOWN = 8;
const MAX_PATHS_SHOWN = 3;
/** Everything the auto section is made from. The CLI builds it after it has looked at git and the files. */
export interface SyncSummary {
  date: string; // local "YYYY-MM-DD"
  time: string; // local "HH:MM"
  commit: string | null; // HEAD hash, null when there is no commit
  uncommitted: boolean;
  files: readonly ChangedFile[]; // the new changes, sorted by path
  omitted: number; // paths over the 200 cap
  exportsByPath: Readonly<Record<string, string[]>>; // from the map; files not in the map have none
  questionCount: number;
}
/** Cuts to `max` code points; with `ellipsis` the last 3 become `...`. */
function cut(text: string, max: number, ellipsis: boolean): string {
  const points = Array.from(text);
  if (points.length <= max) return text;
  return ellipsis ? points.slice(0, max - 3).join("") + "..." : points.slice(0, max).join("");
}
/**
 * Makes a path or name safe for one Markdown table cell or code span: control characters become a space,
 * `<!--` and `-->` are removed until none is left, a backtick becomes `'`, `|` becomes `\|`, and it is cut to 200 characters.
 */
export function cleanInline(text: string): string {
  let clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
  for (;;) {
    const before = clean;
    clean = clean.replaceAll("<!--", "").replaceAll("-->", "");
    if (clean === before) break;
  }
  return cut(clean.replaceAll("`", "'").replaceAll("|", "\\|"), MAX_INLINE_CHARS, false);
}
const code = (text: string): string => `\`${cleanInline(text)}\``;
/** `no commits yet`, `` `abc1234` `` or `` `abc1234` + uncommitted ``. */
function commitLabel(summary: SyncSummary): string {
  if (summary.commit === null) return "no commits yet";
  const short = `\`${cleanInline(summary.commit.slice(0, 7))}\``;
  return summary.uncommitted ? `${short} + uncommitted` : short;
}
/** One changelog line: date, time, commit label, file count, line stat and up to 3 paths; at most 300 characters. */
export function formatChangelogEntry(summary: SyncSummary): string {
  const count = summary.files.length + summary.omitted;
  let added = 0;
  let deleted = 0;
  let created = 0;
  let removed = 0;
  for (const file of summary.files) {
    if (!file.binary) {
      added += file.added;
      deleted += file.deleted;
    }
    if (file.kind === "new") created += 1;
    if (file.kind === "deleted") removed += 1;
  }
  const newPart = created > 0 ? `, ${created} new` : "";
  const deletedPart = removed > 0 ? `, ${removed} deleted` : "";
  const shown = summary.files.slice(0, MAX_PATHS_SHOWN).map((file) => code(file.path));
  const more = count - shown.length;
  let paths = shown.join(", ");
  if (more > 0) paths += shown.length > 0 ? ` and ${more} more` : `${more} more`;
  const head = `- ${summary.date} ${summary.time}, ${commitLabel(summary)}: ${count} ${count === 1 ? "file" : "files"} (+${added} -${deleted}${newPart}${deletedPart})`;
  return cut(paths === "" ? head : `${head}: ${paths}`, MAX_ENTRY_CHARS, true);
}
/** True for a line that can be kept in the changelog: right format, short, and no HTML comment marker. */
function isEntry(line: string): boolean {
  return ENTRY_PATTERN.test(line) && Array.from(line).length <= MAX_ENTRY_CHARS && !line.includes("<!--") && !line.includes("-->");
}
/** Reads the changelog lines back from an auto section body: the valid entries after the `## Changelog` heading, in order. */
export function parseChangelog(body: string): string[] {
  const lines = body.replaceAll("\r\n", "\n").split("\n");
  const heading = lines.indexOf("## Changelog");
  if (heading === -1) return [];
  return lines.slice(heading + 1).filter(isEntry);
}
function quizLine(count: number): string {
  if (count === 0) return "Quiz: none (no JS or TS file changed).";
  return `Quiz: ${count} ${count === 1 ? "question" : "questions"} saved, run \`seance quiz\`.`;
}
function changeCell(file: ChangedFile): string {
  if (file.kind === "deleted") return "deleted";
  if (file.kind === "new") return "new";
  if (file.binary) return "binary";
  return `+${file.added} -${file.deleted}`;
}
function exportsCell(names: readonly string[] | undefined): string {
  if (names === undefined || names.length === 0) return "";
  const shown = names.slice(0, MAX_EXPORTS_SHOWN).map(code).join(", ");
  const more = names.length - MAX_EXPORTS_SHOWN;
  return more > 0 ? `${shown} +${more} more` : shown;
}
/** The whole auto section body: the latest change, then the changelog with the new entry first and up to 9 earlier ones. */
export function renderAutoBody(summary: SyncSummary, previous: readonly string[]): string {
  const lines = ["## Latest change", `Synced ${summary.date} ${summary.time}, ${commitLabel(summary)}. ${quizLine(summary.questionCount)}`, ""];
  lines.push("| File | Change | Exports |", "|---|---|---|");
  for (const file of summary.files.slice(0, MAX_TABLE_ROWS)) {
    const names = Object.hasOwn(summary.exportsByPath, file.path) ? summary.exportsByPath[file.path] : undefined;
    lines.push(`| ${code(file.path)} | ${changeCell(file)} | ${exportsCell(names)} |`);
  }
  lines.push("");
  const rest = summary.files.length + summary.omitted - MAX_TABLE_ROWS;
  if (rest > 0) lines.push(`And ${rest} more ${rest === 1 ? "file" : "files"}.`, "");
  lines.push("## Changelog", formatChangelogEntry(summary), ...previous.filter(isEntry).slice(0, MAX_CHANGELOG - 1));
  return lines.join("\n") + "\n";
}
