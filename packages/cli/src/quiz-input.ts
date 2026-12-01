// What `seance quiz` and the MCP `start_quiz` tool quiz on: which files, the structure map read from them, and which questions are usable.
// Moved unchanged from commands/quiz.ts in Task 11, except that `choosePaths` returns undefined instead of stopping the command.
import { MAP_LIMITS, QuizItemSchema, buildStructureMap, parseNulPaths, pickQuizFiles } from "@seance/core";
import type { QuizItem, SourceFile, StructureMap } from "@seance/core";
import type { GitRunner } from "./git.js";
import { readExisting } from "./init-fs.js";
import { isSafeRelativePath } from "./quiz-ui.js";

const MAX_FILE_BYTES = 102_400;
const MAX_SESSION_QUESTIONS = 10;

/** The paths to quiz on: the pending quiz's files, else the JS/TS files git knows. `undefined` when git cannot answer. */
export async function choosePaths(git: GitRunner, pendingFiles: readonly string[] | undefined): Promise<string[] | undefined> {
  if (pendingFiles !== undefined) return pickQuizFiles(pendingFiles.filter(isSafeRelativePath));
  const listed = await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (!listed.ok) return undefined;
  return pickQuizFiles(parseNulPaths(listed.stdout).filter(isSafeRelativePath));
}

/** Reads the files (100 KB each and in total) and builds the structure map; a throw gives an empty map. */
export async function readMap(root: string, paths: readonly string[]): Promise<{ map: StructureMap; files: SourceFile[]; bytes: number }> {
  const files: SourceFile[] = [];
  let bytes = 0;
  for (const path of paths) {
    const read = await readExisting(root, path, MAX_FILE_BYTES);
    if (read?.type !== "file") continue; // missing, too large, not UTF-8 or unsafe: skipped
    const size = Buffer.byteLength(read.content);
    if (bytes + size > MAP_LIMITS.maxTotalBytes) break;
    bytes += size;
    files.push({ path, content: read.content });
  }
  try {
    return { map: buildStructureMap(files), files, bytes };
  } catch {
    return { map: { schemaVersion: 1, files: [] }, files: [], bytes: 0 };
  }
}

/** Keeps the questions that pass the schema, with unique ids, at most 10. */
export function usable(questions: readonly QuizItem[]): QuizItem[] {
  const seen = new Set<string>();
  const kept: QuizItem[] = [];
  for (const item of questions) {
    if (seen.has(item.id) || !QuizItemSchema.safeParse(item).success) continue;
    seen.add(item.id);
    kept.push(item);
    if (kept.length === MAX_SESSION_QUESTIONS) break;
  }
  return kept;
}
