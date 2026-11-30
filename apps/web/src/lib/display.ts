// Display helpers: plain text for anything that came from outside, dates, plurals, counts and the "who made this" lines.
// Pure: no React, no DOM.
import { toPlainText } from "@seance/core";
import type { AssembledQuiz, GradeResponse, StructureMap } from "@seance/core";

/** Text from the API, the map, the user or storage, made safe to show: no escape sequences, control or bidi characters. Line breaks are kept. */
export function displayText(text: string, maxChars?: number): string {
  return maxChars === undefined ? toPlainText(text, { keepNewlines: true }) : toPlainText(text, { keepNewlines: true, maxChars });
}

/** `YYYY-MM-DD` in the local time zone. */
export function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** A score from 0 to 1 as a whole percent, for example 0.666 gives 67. */
export function percent(score: number): number {
  return Math.round(Math.min(1, Math.max(0, score)) * 100);
}

/** `1 file`, `2 files`. */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export interface MapCounts {
  files: number;
  functions: number;
  classes: number;
  imports: number;
  exports: number;
}

/** How many of each thing the map holds. Exports count ES exports plus CommonJS export names. */
export function mapCounts(map: StructureMap): MapCounts {
  const counts: MapCounts = { files: map.files.length, functions: 0, classes: 0, imports: 0, exports: 0 };
  for (const file of map.files) {
    counts.functions += file.functions.length;
    counts.classes += file.classes.length;
    counts.imports += file.imports.length;
    counts.exports += file.exports.length + file.commonjsExports.length;
  }
  return counts;
}

/** The line above the map cards (requirement 3.1). */
export function mapSummaryLine(map: StructureMap): string {
  const c = mapCounts(map);
  return `The spirits see ${plural(c.files, "file", "files")}, ${plural(c.functions, "function", "functions")}, ${plural(c.classes, "class", "classes")}, ${plural(c.imports, "import", "imports")} and ${plural(c.exports, "export", "exports")}.`;
}

const PROVIDER_NAMES: Record<string, string> = { gemini: "Gemini", nvidia: "NVIDIA", openrouter: "OpenRouter" };

function providerLabel(servedBy: string, model: string | undefined): string {
  const name = PROVIDER_NAMES[servedBy] ?? displayText(servedBy, 40);
  return model === undefined ? name : `${name} (${displayText(model, 200)})`;
}

/** Who wrote the questions (requirement 5.3). */
export function servedByLine(quiz: Pick<AssembledQuiz, "servedBy" | "model" | "local">): string {
  if (quiz.servedBy === "structural") {
    return quiz.local ? "Questions from the code structure (Seance API unreachable)" : "Questions from the code structure (AI unavailable)";
  }
  return `Questions by ${providerLabel(quiz.servedBy, quiz.model)}`;
}

/** Who graded an explain answer (requirement 4.5). */
export function gradedByLine(by: { servedBy: GradeResponse["servedBy"]; model?: string; local: boolean }, rough: boolean): string {
  if (rough) return "rough keyword grade";
  if (by.servedBy === "keyword") return "graded by keywords";
  return `graded by ${providerLabel(by.servedBy, by.model)}`;
}
