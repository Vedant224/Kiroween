# Design: `seance sync` (Task 6)

Core stays pure (no fs, git, env, clock). The CLI passes in git output, file contents, snapshot values and the clock. No new npm dependency; `@seance/ai` is not used (D1 default). Reused as they are: `findBlock`, `AUTO_START`, `AUTO_END` (`markers.ts`), `buildStructureMap`, `MAP_LIMITS`, `normalisePath` (`structure-map.ts`), `generateStructuralQuestions` (`structural-questions.ts`), `QuizItemSchema` (`ai-schemas.ts`), `contentHash` (`write-plan.ts`), `Card` (`sm2.ts`), and `readExisting`, `resolveRoot`, `writeAtomic`, `errorCode`, `REAL_WRITE_OPS`, `WriteOps` (`cli/src/init-fs.ts`).

## Data flow
```mermaid
flowchart LR
  A[git: repo? HEAD? base?] --> B[git diff --numstat + ls-files]
  B --> C[mergeChangeLists<br/>exclude, sort, cap 200]
  C --> D[lstat + git hash-object<br/>snapshot values]
  D --> E[selectNewChanges]
  E -->|none| X[exit 0, write nothing]
  E --> F[pickMapFiles -> readExisting<br/>buildStructureMap<br/>generateStructuralQuestions]
  F --> G[renderAutoBody<br/>parseChangelog + formatChangelogEntry]
  G --> H[mergeAutoSections -> write PROJECT.md]
  H --> I[write .seance/state.json]
```
Only `A`, `B`, `D`, `F` (reads) and `H`, `I` (writes) touch the disk or git, all in `commands/sync.ts` and `git.ts`.

## Types
```ts
// core/seance-state.ts
export const STATE_PATH = ".seance/state.json";
export const STATE_LIMITS = { maxBytes: 262_144, maxSnapshotFiles: 200, maxPathChars: 500,
  maxPendingFiles: 50, maxQuestions: 10, maxCards: 200, maxCardKeyChars: 100 } as const;
export type SnapshotValue = string;           // /^(blob:[0-9a-f]{40}([0-9a-f]{24})?|deleted|other)$/
export interface LastSync { at: string; commit: string | null; files: Record<string, SnapshotValue> }  // at: ISO UTC
export interface PendingQuiz { id: string; createdAt: string; commit: string | null; uncommitted: boolean;
  files: string[]; questions: QuizItem[] }   // files: map file paths, for Task 7's AI quiz
export interface SeanceState { schemaVersion: 1; lastSync?: LastSync; pendingQuiz?: PendingQuiz;
  cards: Record<string, Card> }              // cards: concept -> SM-2 card, filled by Task 7
export const SeanceStateSchema;              // zod; see "State file"
export function emptyState(): SeanceState;   // { schemaVersion: 1, cards: {} }
export function serializeState(state: SeanceState): string;  // JSON.stringify(state, null, 2) + "\n"

// core/git-parse.ts
export interface NumstatEntry { path: string; added: number; deleted: number; binary: boolean }
export function parseNumstatZ(output: string): NumstatEntry[];  // `git diff --numstat -z --no-renames`
export function parseNulPaths(output: string): string[];        // `git ls-files -z`, `git diff --name-only -z`

// core/sync-changes.ts
export const MAX_CHANGED_FILES = 200;
export const MAX_MAP_FILES = 50;
export interface RawChange { path: string; added: number; deleted: number; binary: boolean; untracked: boolean }
export type ChangeKind = "modified" | "new" | "deleted";
export interface ChangedFile extends RawChange { kind: ChangeKind; snapshot: SnapshotValue }
export function isExcludedPath(path: string): boolean;          // PROJECT.md, .seance/..., .kiro/seance/..., node_modules/ segment, CR, LF, U+FFFD
export function mergeChangeLists(tracked: NumstatEntry[], untracked: string[]): { changes: RawChange[]; omitted: number };
export function selectNewChanges(files: ChangedFile[], last: Readonly<Record<string, SnapshotValue>> | undefined): ChangedFile[];
export function buildSnapshot(files: ChangedFile[]): Record<string, SnapshotValue>;
export function changeFingerprint(files: ChangedFile[]): string; // contentHash of the sorted "path\tsnapshot\n" lines
export function pickMapFiles(files: ChangedFile[]): string[];

// core/sync-render.ts
export const MAX_TABLE_ROWS = 20;
export const MAX_CHANGELOG = 10;
export const MAX_ENTRY_CHARS = 300;
export const ENTRY_PATTERN = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}, \S.*$/;
export interface SyncSummary {
  date: string; time: string;               // local "YYYY-MM-DD", "HH:MM", from the CLI
  commit: string | null;                    // HEAD hash, null when there is no commit
  uncommitted: boolean;
  files: ChangedFile[];                     // the new changes, sorted by path
  omitted: number;                          // paths over the 200 cap
  exportsByPath: Readonly<Record<string, string[]>>;  // from the map; files not in the map have none
  questionCount: number;
}
export function cleanInline(text: string): string;       // req 5.5
export function formatChangelogEntry(summary: SyncSummary): string;
export function parseChangelog(body: string): string[];
export function renderAutoBody(summary: SyncSummary, previous: readonly string[]): string;

// core/markers.ts (added)
export type AutoMerge = { status: "ok"; text: string; changed: boolean } | { status: "missing" } | { status: "malformed" };
export function mergeAutoSections(text: string, body: string): AutoMerge;  // RangeError if body contains AUTO_START or AUTO_END

// cli/git.ts
export type GitResult = { ok: true; stdout: string } | { ok: false; reason: "not-found" | "failed" | "timeout" | "too-large" };
export type GitRunner = (args: readonly string[]) => Promise<GitResult>;
export function createGitRunner(cwd: string, options?: { gitPath?: string; prefixArgs?: string[]; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; timeoutMs?: number }): GitRunner;
// tests only: prefixArgs go before "-c" (so gitPath = process.execPath, prefixArgs = [fakeGitScript] runs a Node script); timeoutMs default 10_000
// (changed after review) findGit: the absolute path of git found on PATH, or undefined (req 2.5)
export interface FindGitOptions { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; name?: string; isProgram?: (path: string) => Promise<boolean> }
export function findGit(options?: FindGitOptions): Promise<string | undefined>;
// env default process.env, platform default process.platform, name default "git", isProgram default = regular file (and executable on POSIX)

// cli/commands/sync.ts
export interface SyncOptions { dir?: string; dryRun?: boolean }
export interface SyncDeps { cwd: string; out: (line: string) => void; now: () => Date;
  git?: GitRunner;                // tests: a runner with a test env, or a fake
  fs?: Partial<WriteOps>;         // tests: make a write fail
  buildMap?: typeof buildStructureMap }  // (changed after review) tests: make the map step throw
export function runSync(options: SyncOptions, deps: SyncDeps): Promise<number>;  // exit code; never calls process.exit
```

## Git runner (req 2.x)
**(changed after review) Finding git (2.5).** `findGit({ env, platform, name })` reads `PATH` (on win32 the key is matched case-insensitively, `Path`), splits it with `;` (win32) or `:` and, for each entry in order, strips a pair of surrounding double quotes (win32), skips it when it is empty or `path.win32.isAbsolute` / `path.posix.isAbsolute` (by `platform`) is false, then checks `<entry>/<name>.exe` (win32) or `<entry>/<name>` (other) with `isProgram` and returns the first hit. No hit gives `undefined`. A relative entry therefore never resolves against the target folder, whatever the platform. `createGitRunner` calls `findGit` once, on the first run, and keeps the answer: `gitPath` undefined -> `findGit({ env: { ...process.env, ...options.env }, platform })`; `gitPath` absolute -> used as given (tests: `process.execPath`); `gitPath` relative -> looked up by `findGit({ name: gitPath })`, so a test name such as `seance-no-such-git` gives `not-found`. `undefined` gives `{ ok: false, reason: "not-found" }` without starting a process.

`createGitRunner` calls `execFile(<absolute path>, [...(prefixArgs ?? []), "-c", "core.fsmonitor=false", ...args], { cwd, timeout: 10_000, maxBuffer: 1_048_576, windowsHide: true, encoding: "utf8", env: { ...process.env, ...options.env, GIT_OPTIONAL_LOCKS: "0" } })`. It never throws. Error mapping: `error.code === "ENOENT"` -> `not-found`; `error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"` -> `too-large`; `error.killed === true` -> `timeout`; anything else (also a non-zero exit) -> `failed`. stderr is ignored. Calls used:

| Purpose | args (after `-c core.fsmonitor=false`) | Used when |
|---|---|---|
| in a work tree | `rev-parse --is-inside-work-tree` (stdout trimmed must be `true`) | always |
| HEAD | `rev-parse --verify -q HEAD^{commit}` (fails -> no commit) | always |
| base exists | `cat-file -e <lastSync.commit>^{commit}` | state has a commit different from HEAD |
| tracked changes | `diff --numstat -z --no-renames --no-ext-diff --no-textconv --relative <base> --` | there is a HEAD |
| untracked | `ls-files -z --others --exclude-standard` | there is a HEAD |
| all files | `ls-files -z --cached --others --exclude-standard` | no HEAD (every file `untracked: true`) |
| uncommitted | `diff --name-only -z --no-ext-diff --relative HEAD --` | base differs from HEAD (else: uncommitted = kept change set before the snapshot filter is non-empty) |
| hashes | `hash-object --no-filters -- <up to 50 paths>` (one hash per line, in order) | per batch of regular files |

Any `ok: false` (except `cat-file` and `rev-parse HEAD`, whose failure has a meaning) stops the sync with the line of "Output", exit 0. A hash line count that differs from the batch size counts as `failed`.

## Change selection
**`parseNumstatZ`**: split on `\0`; each record is `<added>\t<deleted>\t<path>`; `-\t-\t<path>` is binary (`added = deleted = 0`, `binary: true`); a record that does not match `/^(\d+|-)\t(\d+|-)\t(.+)$/s` (or mixes `-` and a number) is skipped. Never throws. **`parseNulPaths`**: split on `\0`, drop empty strings.

**`mergeChangeLists`**: tracked entries plus untracked paths (`added 0, deleted 0, binary false, untracked true`); drop `isExcludedPath`; on a duplicate path keep the tracked entry; sort by UTF-16 code unit; keep the first 200, `omitted` = the rest. `isExcludedPath(p)`: `p === "PROJECT.md"`, `p === ".seance"` or `p.startsWith(".seance/")`, **(changed after review)** `p.startsWith(".kiro/seance/")`, `p.startsWith("node_modules/")` or `p.includes("/node_modules/")`, or `p` contains `\r`, `\n` or `\uFFFD`, **or (changed after review) `p.length > STATE_LIMITS.maxPathChars`** (500 UTF-16 code units, the limit the state schema checks). Inside `mergeChangeLists` the first group (name rules) is dropped silently, while a path that is excluded only for its length is dropped and added to `omitted` (once per distinct path, also when it is in both lists). So `changes.length + omitted` = number of distinct paths that are not excluded by the name rules.

**Snapshot value** (CLI, req 3.4): `lstat` of the path under the root: `ENOENT` -> `deleted`; not a regular file -> `other`; else `blob:` + hash-object line. **Kind**: `deleted` when the snapshot is `deleted`, else `new` when `untracked`, else `modified`.

**`selectNewChanges(files, last)`**: keeps, in order, every file with `last === undefined || last[file.path] !== file.snapshot`. **`buildSnapshot`**: `{ [path]: snapshot }` for every file given (the CLI passes the whole kept change set, not only new changes). **`changeFingerprint`**: `contentHash(lines.join(""))` with `lines` = sorted `${path}\t${snapshot}\n`. Seed and quiz id: `hex = fingerprint.slice(8)` (8 hex digits), `seed = parseInt(hex, 16)`, `id = "sync-" + hex`.

**`pickMapFiles`**: paths of files with `kind !== "deleted"` and a lower-cased extension in `.js .jsx .mjs .cjs .ts .tsx .mts .cts`, sorted, first 50.

## Auto section text (req 5.x)
**`cleanInline(text)`**: replace `[\u0000-\u001f\u007f-\u009f\u2028\u2029]` with a space; repeat `replaceAll("<!--", "")` then `replaceAll("-->", "")` until neither occurs; `` ` `` -> `'`; `|` -> `\|`; cut to 200 code points. Every path and export name goes through it and is then wrapped in backticks.

**Commit label**: `commit === null` -> `no commits yet`; else `` `<first 7 chars>` `` plus ` + uncommitted` when `uncommitted`.

**`formatChangelogEntry`**: `- {date} {time}, {label}: {n} {file|files} (+{a} -{d}{newPart}{delPart}): {paths}` where `n = files.length + omitted`, `a`/`d` = sums over non-binary files, `newPart = ", {k} new"` when k > 0, `delPart = ", {x} deleted"` when x > 0, `paths` = the first 3 cleaned paths of `files` in backticks joined by `, `, then ` and {m} more` when `m = n - shown` is above 0. When longer than 300 code points: cut to 297 and add `...`.

**`parseChangelog(body)`**: normalise `\r\n` to `\n`; find the first line equal to `## Changelog`; return every later line that matches `ENTRY_PATTERN` and has at most 300 code points, in order (other lines are dropped). No heading -> `[]`.

**`renderAutoBody(summary, previous)`**: lines joined by `\n`, final `\n`:
```
## Latest change
Synced {date} {time}, {label}. {quiz}

| File | Change | Exports |
|---|---|---|
| `{path}` | {change} | {exports} |        (one row per file, at most 20)
And {r} more files.                        (only when files.length + omitted > 20; r = that minus 20; blank line before it)

## Changelog
{formatChangelogEntry(summary)}
{previous[0..8]}
```
`{quiz}`: `Quiz: {q} questions saved, run \`seance quiz\`.` (`1 question` when q = 1) or `Quiz: none (no JS or TS file changed).` when q = 0. `{change}`: `deleted`, `new`, `binary`, else `+{added} -{deleted}`. `{exports}`: the first 8 names of `exportsByPath[path]` cleaned and backticked, joined by `, `, then ` +{k} more`; empty when none. The CLI builds `exportsByPath` from the map: per file, `exports[].name` except `*`, then `commonjsExports`, duplicates removed, order kept.

**`mergeAutoSections(text, body)`**: `findBlock(text, AUTO_START, AUTO_END)`; not `ok` -> return its state. `eol = text.includes("\r\n") ? "\r\n" : "\n"`; `norm = body.replace(/\r\n?/g, "\n")`, add `\n` when it does not end with one; `next = text.slice(0, bodyStart) + eol + norm.replaceAll("\n", eol) + text.slice(bodyEnd)`; return `{ status: "ok", text: next, changed: next !== text }`. Removing every CR from the body keeps the `eol` choice stable, which makes the merge idempotent.

## State file (req 6.x)
`SeanceStateSchema` = `z.looseObject({ schemaVersion: z.literal(1), lastSync: lastSyncSchema.optional(), pendingQuiz: pendingSchema.optional(), cards: z.record(key100, cardSchema).refine(<= 200 keys).default({}) })`.
- `lastSyncSchema` = `z.object({ at: z.iso.datetime(), commit: hash.nullable(), files: z.record(path500, snapshotValue).refine(<= 200 keys) })`; `hash` = `/^[0-9a-f]{40}([0-9a-f]{24})?$/`.
- `pendingSchema` = `z.looseObject({ id: /^sync-[0-9a-f]{8}$/, createdAt: z.iso.datetime(), commit: hash.nullable(), uncommitted: z.boolean(), files: z.array(path500).max(50), questions: z.array(QuizItemSchema).max(10) })`.
- `cardSchema` = `z.looseObject({ ease: z.number().finite().min(1.3), interval: z.int().min(0).max(365), repetitions: z.int().min(0), dueAt: /^\d{4}-\d{2}-\d{2}$/ })`.

Unknown keys survive at the top level, in `pendingQuiz` and in each card, so Task 7 adds fields (for example `results`) without a schema version bump. A structural question becomes a quiz item as `{ ...q, origin: "structural" }`. Read cap 256 KB through `readExisting`; a file over the cap is `other` (req 6.3).

## CLI flow (`runSync`)
1. Resolve `dir` against `cwd`, `stat` it (1.3), `resolveRoot`. Create the runner (`deps.git` or `createGitRunner(root)`).
2. `rev-parse --is-inside-work-tree`, then `rev-parse --verify -q HEAD^{commit}` -> `head` (40/64 hex) or null.
3. Read the state file (`readExisting`, 256 KB, `JSON.parse` in try/catch, `SeanceStateSchema.safeParse`). Invalid -> `stateUsable = false`, `last = undefined` (6.3). Absent -> `emptyState()`.
4. Base: `last.commit` if set, different from `head`, and `cat-file -e` succeeds; `last.commit === head` -> `head`; `cat-file` fails -> `head` with the 3.2 line; no `head` -> none.
5. Change lists (table above) -> `mergeChangeLists` -> snapshot values (`lstat`, hash batches) -> `ChangedFile[]`. Uncommitted check.
6. `selectNewChanges(all, last?.files)`. Empty -> print 3.6 line, exit 0. **(changed after review)** Except when `last` is undefined, the state is usable and not `--dry-run`: then write the baseline, a copy of the state with `lastSync = { at, commit: head, files: {} }`, through `writeAtomic` (same `changed` and write-error handling as step 12), print `no changes yet; baseline recorded for the next sync` instead, exit 0 (write error: exit 1). `PROJECT.md` is not read or written.
7. `pickMapFiles` -> read each with `readExisting(root, path, 102_400)`; keep `type: "file"` results while the running byte total (`Buffer.byteLength`) stays <= 102 400; `buildStructureMap`; `generateStructuralQuestions(map, { count: 5, seed })`. An empty pick gives an empty map and 0 questions (`buildStructureMap([])` is fine). **(changed after review)** `buildStructureMap` runs in a try/catch (it throws for two paths that normalise to the same path); a throw gives an empty map, no exports and 0 questions, and the sync goes on. Tests inject the failing builder through `SyncDeps.buildMap`.
8. `now = deps.now()`; local `date`/`time` from `getFullYear`... with zero padding; `at = now.toISOString()`.
9. Read `PROJECT.md` (`readExisting`, 1 MB). If `type: "file"`: `findBlock` body -> `parseChangelog` -> `renderAutoBody` -> `mergeAutoSections`. Otherwise use `renderAutoBody(summary, [])` only for `--dry-run` output.
10. `--dry-run`: print the body and `seance sync: dry run, <q> quiz questions, nothing written`; exit 0.
11. Write `PROJECT.md` with `writeAtomic(root, "PROJECT.md", merged.text, original)` when `merged.changed`. `changed` result -> 5.8 line.
12. When `stateUsable`: new state = old state (all unknown keys) with `lastSync = { at, commit: head, files: buildSnapshot(all) }` and, when q > 0, `pendingQuiz` (4.5). Validate with the schema again (a programming error here is a failed write), then `writeAtomic(root, STATE_PATH, serializeState(state), originalStateText)`.
13. Print the summary lines, exit 0. A thrown write error -> 7.2 line, exit 1 (a `PROJECT.md` already written stays written).

`src/index.ts` adds `program.command("sync").description("Update PROJECT.md and save a quiz on the latest change").option("--dir <path>", ...).option("--dry-run", ...)` calling `runSync(options, { cwd: process.cwd(), out: console.log, now: () => new Date() })`.

## Output
Every line starts with `seance sync: `.

| Case | Line | Exit |
|---|---|---|
| `git` missing | `git not found; nothing synced` | 0 |
| not a work tree | `not a git repository; nothing synced` | 0 |
| a git call failed / timed out / too large | `git <sub-command> failed (<reason>); nothing synced` | 0 |
| base gone | `last synced commit not found, comparing with HEAD` | (continues) |
| nothing new | `no new changes since the last sync` | 0 |
| nothing new, no earlier sync, state usable (changed after review) | `no changes yet; baseline recorded for the next sync` | 0 |
| synced | `{n} changed {file|files} since the last sync (+{a} -{d})` | 0 |
| PROJECT.md written / same | `PROJECT.md updated` / `PROJECT.md unchanged` | |
| PROJECT.md absent | `PROJECT.md not found; run seance init` | |
| no markers | `PROJECT.md has no seance:auto section; run seance init` | |
| broken markers | `PROJECT.md has a broken seance:auto section; fix the markers by hand` | |
| not a regular UTF-8 file / over 1 MB | `PROJECT.md skipped (not a regular UTF-8 file under 1 MB)` | |
| changed during sync | `PROJECT.md skipped (changed during sync)` | |
| quiz saved | `{q} quiz questions saved; run seance quiz` | |
| no questions | `no JS or TS changes to quiz on` | |
| state invalid | `.seance/state.json is invalid; fix or delete it (quiz not saved)` | |
| write failed | `could not write {path}: {code}` | 1 |

## Correctness properties (fast-check, `numRuns` 100)
Generators: `arbText` = strings from a pool of `a`, ` `, `\n`, `\r\n`, `\r`, `\uFEFF`, `<!--`, `-->`, `#`, `|`, `` ` `` and `fc.string()`, with no `AUTO_START`/`AUTO_END`; `arbChangedFile` = path from a pool (`src/a.ts`, `src/b.tsx`, `lib/c.mjs`, `README.md`, `img.png`, `x|y.ts`, `` a`b.js ``, `p<!--q.ts`) or `fc.string`, random counts 0-10 000, random kind/snapshot; `arbSummary` = 0-30 files, omitted 0-300, commit null or 40 hex, random booleans, export lists of 0-12 random names, questionCount 0-5; `arbSnapshot` = record over a subset of the same paths.

| # | Property | Req |
|---|---|---|
| P1 | For `p`, `s`, `old`, `body` from `arbText`: `mergeAutoSections(p + AUTO_START + old + AUTO_END + s, body)` is `ok` and its text starts with `p + AUTO_START` and ends with `AUTO_END + s`, exactly (outside text byte for byte, BOM included). | 5.4 |
| P2 | Idempotent: merging the result again with the same `body` gives the same text and `changed: false`. | 5.4 |
| P3 | For any `fc.string()` mixed with markers: `mergeAutoSections` never throws for a body without markers, and returns `missing`/`malformed` exactly when `findBlock` does. | 5.7 |
| P4 | `renderAutoBody(arbSummary, previous)`: deterministic; ends with `\n`; contains no `\r`, `<!--` or `-->`; at most 20 table rows; at most 10 lines match `ENTRY_PATTERN`; `mergeAutoSections` accepts it. | 5.1, 5.5 |
| P5 | Round trip: with `previous` = 0-15 entries made by `formatChangelogEntry`, `parseChangelog(renderAutoBody(s, previous))` deep-equals `[formatChangelogEntry(s), ...previous.slice(0, 9)]`. | 5.1, 5.3 |
| P6 | `formatChangelogEntry` gives one line (no `\n`, `\r`) of at most 300 code points that matches `ENTRY_PATTERN`. | 5.2 |
| P7 | `parseNumstatZ` never throws on `fc.string()`; for generated entries (paths without `\0`, `\t` in the counts) serialised as git does, it returns them unchanged. | 3.1 |
| P8 | `selectNewChanges`: result is an ordered subset; `last` undefined -> all files; `last = buildSnapshot(files)` -> `[]`; a file whose snapshot differs from `last` is in the result. | 3.5, 3.6 |
| P9 | `mergeChangeLists`: sorted, no duplicate path, no excluded path (a path over 500 characters is excluded, changed after review), at most 200, `changes.length + omitted` = number of distinct input paths that are not excluded by the name rules (so a long path counts as omitted); every kept path fits the state schema. `pickMapFiles`: sorted subset, allowed extensions only, no `deleted`, at most 50. | 3.3, 4.1 |
| P10 | For any valid state with random extra top-level and card keys: `SeanceStateSchema.parse(JSON.parse(serializeState(parsed)))` deep-equals `parsed`, extra keys kept. | 6.1 |

## Example tests (exact values)
- **E1** `mergeAutoSections("# P\n\nintro\n<!-- seance:auto:start -->\nold\n<!-- seance:auto:end -->\ntail\n", "## Latest change\nX")` -> `{ status: "ok", changed: true, text: "# P\n\nintro\n<!-- seance:auto:start -->\n## Latest change\nX\n<!-- seance:auto:end -->\ntail\n" }`.
- **E2** Same with every `\n` of the text as `\r\n` -> the text with `"\r\n## Latest change\r\nX\r\n"` as the body. `mergeAutoSections("a", "x")` -> `{ status: "missing" }`; with two start markers -> `{ status: "malformed" }`; body containing `AUTO_END` -> RangeError.
- **E3** `parseNumstatZ("3\t1\tsrc/a.ts\0-\t-\timg.png\0x\ty\0")` -> `[{ path: "src/a.ts", added: 3, deleted: 1, binary: false }, { path: "img.png", added: 0, deleted: 0, binary: true }]`.
- **E4** `mergeChangeLists([{ path: "src/a.ts", added: 3, deleted: 1, binary: false }, { path: "PROJECT.md", added: 9, deleted: 0, binary: false }], ["src/a.ts", "new.ts", ".seance/state.json"])` -> `changes` = `new.ts` (untracked) then `src/a.ts` (tracked entry), `omitted: 0`.
- **E5** `selectNewChanges([a(blob:1…), b(blob:2…)], { "a": "blob:1…", "b": "blob:9…" })` -> `[b]`; with `last` undefined -> `[a, b]`.
- **E6** `formatChangelogEntry` with date `2026-11-30`, time `14:05`, commit `abc1234` + 33 more hex, uncommitted true, files `src/a.ts` modified +30 -2, `src/b.css` new, `src/old.ts` deleted +0 -12, omitted 0 -> ``- 2026-11-30 14:05, `abc1234` + uncommitted: 3 files (+30 -14, 1 new, 1 deleted): `src/a.ts`, `src/b.css`, `src/old.ts` ``. Same with commit null, one file `x.ts` +1 -0 and omitted 4 -> ``- 2026-11-30 14:05, no commits yet: 5 files (+1 -0): `x.ts` and 4 more``.
- **E7** `renderAutoBody` for the first E6 summary, `exportsByPath { "src/a.ts": ["add", "sub"] }`, questionCount 5, previous `["- 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`"]` ->
  ```
  ## Latest change
  Synced 2026-11-30 14:05, `abc1234` + uncommitted. Quiz: 5 questions saved, run `seance quiz`.

  | File | Change | Exports |
  |---|---|---|
  | `src/a.ts` | +30 -2 | `add`, `sub` |
  | `src/b.css` | new |  |
  | `src/old.ts` | deleted |  |

  ## Changelog
  - 2026-11-30 14:05, `abc1234` + uncommitted: 3 files (+30 -14, 1 new, 1 deleted): `src/a.ts`, `src/b.css`, `src/old.ts`
  - 2026-11-29 09:00, `0000000`: 1 file (+1 -0): `a.ts`
  ```
  (an empty exports cell is two spaces between the pipes, as shown).
- **E8** `cleanInline("a|b`c<!<!---->-->\u0007d")` -> ``a\|b'c<! d`` (loop removes both marker pieces; control char -> space).
- **E9** `SeanceStateSchema.parse({ schemaVersion: 1 })` -> `{ schemaVersion: 1, cards: {} }`; rejects `schemaVersion: 2`, `lastSync.commit: "HEAD; rm -rf"`, a snapshot value `blob:xyz`, 201 snapshot files, 11 questions; keeps `{ results: [1] }` at the top level.

## Integration tests (`commands/sync.test.ts`, real git)
Each test makes a folder with `fs.mkdtemp` under `os.tmpdir()` and runs git through `execFile` (no shell) with env `GIT_CONFIG_GLOBAL=<tmp>/empty.gitconfig`, `GIT_CONFIG_NOSYSTEM=1`, and commits with `-c user.name=t -c user.email=t@example.com -c commit.gpgsign=false`. `runSync` gets `createGitRunner(root, { env })` and a fixed `now`. The suite is skipped (`describe.skipIf`) when `git --version` fails.
- **I1** First sync: repo with one commit (`src/math.ts` exporting `add`), `PROJECT.md` from `seance init`'s template with text before and after the markers. Exit 0; outside text byte for byte the same; auto section lists `src/math.ts`; state has `lastSync.commit === HEAD` and a pending quiz with `files: ["src/math.ts"]` and 1-5 questions that pass `QuizItemSchema`.
- **I2** Second sync with no edit: `no new changes since the last sync`; `PROJECT.md` and state byte for byte the same.
- **I3** Uncommitted edit of `src/math.ts` plus an untracked `src/new.ts`: entry has ` + uncommitted`, both files, `1 new`.
- **I4** Commit those edits, sync again: no new changes (snapshot filter, D2). Then edit `src/new.ts` again: only `src/new.ts` is new.
- **I5** Detached HEAD (`git checkout --detach`) with an edit: synced, exit 0.
- **I6** Repo with no commit and two files: label `no commits yet`, both files `new`, `lastSync.commit: null`.
- **I7** Not a git repo -> `not a git repository; nothing synced`, exit 0, nothing written. A runner with `gitPath: "seance-no-such-git"` -> `git not found; nothing synced`, exit 0.
- **I8** `PROJECT.md` as Latin-1 bytes (`0xE9`), then without markers, then with two start markers: each time bytes unchanged, the matching line, state still written.
- **I9** State file `{` (invalid JSON): bytes unchanged, invalid-state line, `PROJECT.md` updated, exit 0.
- **I10** 205 untracked files: 200 kept, entry says `205 files ... and 202 more`; a JS file of 150 KB is not in the map and does not stop the sync.
- **I11** `--dry-run`: prints the body, writes nothing. A `deps.fs.rename` that throws for `PROJECT.md`: `could not write PROJECT.md: <code>`, exit 1, no `*.seance-tmp-*` left.

**Review fixes (changed after review), in `sync.test.ts` unless noted:**
- **I12** Clean repo, first sync: only `.seance/state.json` is written (`lastSync.commit` = HEAD, `files: {}`), `PROJECT.md` byte for byte the same, the baseline line. Commit another file, sync: that file is reported. A third sync without edits writes nothing (I2 after the anchor). `--dry-run` or an invalid state file write nothing.
- **I13** Target folder below the repo root (`app/`): only changes inside `app/` count, paths are relative to it.
- **I14** `PROJECT.md` changes between the read and the rename (the injected `fs.writeFile` edits it): `PROJECT.md skipped (changed during sync)`, exit 0, the state is still written. The same for `.seance/state.json`: `.seance/state.json skipped (changed during sync)`.
- **I15** No `PROJECT.md`: `PROJECT.md not found; run seance init`, state written.
- **I16** `fs.rename` fails for `.seance/state.json`: `could not write .seance/state.json: EACCES`, exit 1, `PROJECT.md` already updated, no temp file left.
- **I17** Marker files: `core.fsmonitor`, `diff.external` and a `textconv` driver in the repo config each point at a Node script that appends to a marker file. A direct `git status` / `git diff --ext-diff --textconv` proves the markers work; `runSync` leaves them untouched.
- **I18** `SyncDeps.buildMap` throws: exit 0, no question, files still listed, state written.
- `git.test.ts`: a planted `git.exe` (win32) or `git` (POSIX, executable) copy of `process.execPath` in the cwd is not run (a `NODE_OPTIONS=--require` marker proves it); `findGit` skips relative and empty entries, returns the first absolute match, and returns `undefined` when none matches.
- `sync-changes.test.ts`: a 501-character path is omitted and counted (example and P9).

## Error handling
Core functions never throw on data; only `mergeAutoSections` throws `RangeError` when the body contains a marker (a programming error, `renderAutoBody` never does). `runSync` returns 0 for every skip, 1 only for 1.3 and write failures; `index.ts` already maps an unexpected throw to exit 1. No stack traces in normal output.

## Decision log check (added Dec 1: decision log; req 9.x)

**State key.** Top level of `.seance/state.json`: `"decisionLog": { "count": 3, "latestKey": "fnv1a32:1a2b3c4d" }`. `SeanceStateSchema` is not changed (the top level is loose); `runSync` reads it with `DecisionLogStateSchema.safeParse(state.decisionLog)`, so a bad value is `undefined` (baseline) and is replaced on the next write.

**Flow.** New pure helper in `core/decision-log.ts`: `decisionCheck(read, stored)` with `read` = `{ type: "missing" } | { type: "other" } | { type: "file"; text: string }` and `stored` = the raw `state.decisionLog`, returning `{ line?: string; next?: DecisionLogState }` (`next` undefined = keep the stored value):
| read | stored (after safeParse) | compare | line | next |
|---|---|---|---|---|
| missing | any | - | `DECISIONS.md not found; run seance init to create it` | `{ count: 0, latestKey: null }` |
| other | any | - | `DECISIONS.md skipped (not a regular UTF-8 file under 256 KB)` | keep |
| file | undefined / invalid | baseline | none | `decisionLogState(log)` |
| file | valid | new-entry | none | `decisionLogState(log)` |
| file | valid | no-new-entry | `no new entry in DECISIONS.md since the last sync; the agent should add one after each task` | `decisionLogState(log)` |

`runSync` changes: step 6 baseline branch: when the state is usable, read `DECISIONS.md`, call `decisionCheck`, put `next` (if any) into the baseline state, print no decision line. After step 7 (only with new changes and a usable state): read `DECISIONS.md` (`readExisting`, 262 144 bytes; `type: "other"` covers non-UTF-8, too large, symlink, unsafe parent), call `decisionCheck`, keep the line for the end; step 10 `--dry-run` prints it before the `dry run` line; step 12 sets `decisionLog = next` when defined; step 13 prints it as the last line. Output table rows: `no new entry in DECISIONS.md ...`, `DECISIONS.md not found; ...`, `DECISIONS.md skipped (...)`, all exit 0 and only with `seance sync: ` in front.

**Properties and tests.** DS1 (fast-check): `decisionCheck` never throws for any `read` text and any `stored` JSON value (`fc.jsonValue()`); `next`, when set, passes `DecisionLogStateSchema`; feeding `next` back with the same text gives the `no-new-entry` line (with a file). DL5 in seance-init design covers `compareDecisionLog`. Examples: the five table rows. Integration tests (`sync.test.ts`, real git): **I13** sync with a change and a `DECISIONS.md` with 1 entry (no stored record) prints no decision line and stores `count 1`; another change without a new entry prints the warning and exit 0, `PROJECT.md` updated as usual; a third change with an appended entry prints no warning. **I14** no `DECISIONS.md`: the hint line, exit 0, `decisionLog.count 0`; a Latin-1 `DECISIONS.md`: the skipped line, stored record unchanged. **I15** baseline sync on a clean tree records `decisionLog` and prints only the baseline line; `--dry-run` prints the warning and writes nothing.
