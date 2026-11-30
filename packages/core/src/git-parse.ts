// Parses the NUL-separated output of git (`diff --numstat -z`, `ls-files -z`). Pure: the CLI runs git and passes the text in.
// Parsing never throws; a record it does not understand is skipped.
/** One changed file of `git diff --numstat`. A binary file has no line counts, so both are 0. */
export interface NumstatEntry {
  path: string;
  added: number;
  deleted: number;
  binary: boolean;
}
const NUMSTAT_RECORD = /^(\d+|-)\t(\d+|-)\t(.+)$/s;
/** Reads `git diff --numstat -z --no-renames`: records `<added>\t<deleted>\t<path>` separated by NUL. */
export function parseNumstatZ(output: string): NumstatEntry[] {
  const entries: NumstatEntry[] = [];
  for (const record of output.split("\0")) {
    const match = NUMSTAT_RECORD.exec(record);
    if (match === null) continue;
    const [, added = "", deleted = "", path = ""] = match;
    if (added === "-" && deleted === "-") {
      entries.push({ path, added: 0, deleted: 0, binary: true });
    } else if (added !== "-" && deleted !== "-") {
      entries.push({ path, added: Number(added), deleted: Number(deleted), binary: false });
    } // a record that mixes `-` and a number is skipped
  }
  return entries;
}
/** Reads `git ls-files -z` or `git diff --name-only -z`: paths separated by NUL, empty strings dropped. */
export function parseNulPaths(output: string): string[] {
  return output.split("\0").filter((path) => path !== "");
}
