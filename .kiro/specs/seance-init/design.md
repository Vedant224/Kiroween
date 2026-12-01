# Design: `seance init` (Task 5)

Core stays pure (no fs, env, clock, process). `@seance/cli` imports `@seance/core` from its `dist`, like `@seance/ai`, so core is built first. New dependencies only in `packages/cli`: `commander` 15.1.0 and `@inquirer/prompts` 8.7.5 (approved). Check both APIs against the installed typings, not from memory.

## Data flow
```mermaid
flowchart LR
  A[read target folder<br/>package.json, root names,<br/>config, manifest, existing files] --> B[detectProject]
  B --> C[ask: Prompter<br/>or flags / --yes]
  C --> D[evaluateChecklist<br/>second round if incomplete]
  D --> E[InitAnswersSchema]
  E --> F[renderInitFiles]
  F --> G[planInit<br/>decideFileWrite / blocks / markers]
  G -->|--dry-run| H[print plan]
  G --> I[write files, then manifest]
  I --> J[summary]
```
Only `A` and `I` touch the disk (in `commands/init.ts`). Everything from `B` to `G` is core.

## Types
```ts
// core/init-checklist.ts
export const CHECKLIST_IDS = ["projectName", "description", "audience", "language", "framework",
  "packageManager", "testRunner", "experience", "outOfScope", "conventions"] as const;
export type ChecklistId = (typeof CHECKLIST_IDS)[number];
export type AnswerSource = "user" | "suggested" | "detected" | "default" | "undecided";
export interface Answer { value: string; source: AnswerSource }          // value "" when undecided
export type InitAnswers = Partial<Record<ChecklistId, Answer>>;           // a missing id counts as undecided
export interface Suggestion { value: string; label: string; reason: string }
export interface ChecklistItem {
  id: ChecklistId; question: string; required: boolean; kind: "text" | "choice";
  maxLength: number;                       // text items; choice values are short constants
  choices?: readonly string[];             // choice items: allowed values (an "Other" text entry is allowed for framework)
  suggestions?: readonly Suggestion[];     // shown after "I don't know, suggest options"; first = recommended
  decideLater: boolean;                    // offers "Decide later" (-> undecided)
  default?: string;                        // used by --yes when nothing is stored or detected
}
export const CHECKLIST: readonly ChecklistItem[];
export interface ChecklistResult { percent: number; complete: boolean; missingRequired: ChecklistId[]; undecided: ChecklistId[] }
export function evaluateChecklist(answers: InitAnswers): ChecklistResult;
export function cleanAnswerText(text: string, maxLength: number): string;
export const InitAnswersSchema;                                          // zod, built from CHECKLIST

// core/init-detect.ts
export interface FolderSnapshot { folderName: string; packageJson?: string; rootNames: string[] }  // rootNames: file/dir names in the target root
export type Detected = Partial<Record<"projectName" | "description" | "language" | "framework" | "packageManager" | "testRunner", string>>;
export function detectProject(snapshot: FolderSnapshot): Detected;

// core/seance-config.ts
export type Target = "kiro" | "agents-md";
export interface InitSettings { targets: Target[]; gateMode: GateMode; version: string }   // version = @seance/cli version
export interface SeanceConfig {
  schemaVersion: 1; answers: InitAnswers; targets: Target[];
  gate: { mode: GateMode; passMark: number };          // passMark default DEFAULT_PASS_MARK (0.7)
  dependencyGuard: { allow: string[] };                // max 200 entries, each a package name <= 214 chars
  createdWith: string;
}
export interface ManifestRecord { kind: "file" | "block"; hash: string; template: string; templateVersion: number }
export interface Manifest { schemaVersion: 1; records: Record<string, ManifestRecord> }  // key: POSIX path, "#rules" suffix for the AGENTS.md block
export const SeanceConfigSchema;   // zod, .strict() off: unknown top-level keys are kept (3.4)
export const ManifestSchema;       // zod, max 50 records, hash /^fnv1a32:[0-9a-f]{8}$/
export const TEMPLATE_VERSION = 1;

// core/markers.ts (Task 6 builds mergeAutoSections on these)
export const AUTO_START = "<!-- seance:auto:start -->";   // moved from index.ts, still re-exported
export const AUTO_END = "<!-- seance:auto:end -->";
export const RULES_START = "<!-- seance:rules:start -->";
export const RULES_END = "<!-- seance:rules:end -->";
export type BlockState =
  | { state: "missing" }
  | { state: "malformed" }
  | { state: "ok"; bodyStart: number; bodyEnd: number; body: string };   // body = text between the two markers
export function findBlock(text: string, start: string, end: string): BlockState;
export function replaceBlockBody(text: string, start: string, end: string, body: string): string;  // throws RangeError unless state ok
export function appendBlock(text: string, start: string, end: string, body: string): string;       // throws RangeError unless state missing
export function hasAutoSection(text: string): boolean;                // unchanged behaviour

// core/init-templates.ts
export type RenderedUnit =
  | { kind: "file"; path: string; template: string; content: string }               // tracked (5.x)
  | { kind: "block"; path: "AGENTS.md"; template: "agents-rules"; body: string; newFile: string }  // newFile = content when AGENTS.md is missing
  | { kind: "create-only"; path: "PROJECT.md"; content: string; autoBody: string }  // autoBody = placeholder appended with markers (6.2)
  | { kind: "data"; path: ".seance/config.json"; content: string };
export function renderInitFiles(answers: InitAnswers, settings: InitSettings, config?: SeanceConfig): RenderedUnit[];

// core/dependency-guard.ts
export interface GuardVerdict { verdict: "allow" | "block"; packages: string[] }   // packages: blocked names, first-seen order, no duplicates
export function classifyShellCommand(command: string, allow: readonly string[]): GuardVerdict;
export function guardMessage(packages: string[]): string;
export const DEPENDENCY_GUARD_SCRIPT: string;   // the .mjs source; same rules as classifyShellCommand

// core/write-plan.ts
export function normaliseForHash(text: string): string;
export function contentHash(text: string): string;                    // "fnv1a32:" + 8 hex of fnv1a32(normaliseForHash(text))
export type FileAction = "create" | "update" | "unchanged" | "skip-edited" | "skip-foreign";
export type Existing = { type: "file"; content: string } | { type: "other" };   // other = symlink, folder, too large to read
export function decideFileWrite(existing: Existing | undefined, record: ManifestRecord | undefined, newContent: string): FileAction;
export type PlanAction = FileAction | "append-markers" | "append-rules" | "skip-broken-markers";
export interface PlannedWrite { path: string; action: PlanAction; content?: string; record?: ManifestRecord }   // content = full new file text for create/update/append
export interface InitPlan { writes: PlannedWrite[]; manifest: Manifest; warnings: string[] }
export function planInit(units: RenderedUnit[], existing: ReadonlyMap<string, Existing>, manifest: Manifest): InitPlan;

// cli/prompter.ts
export interface Choice<T extends string> { value: T; name: string; description?: string }
export interface Prompter {
  text(q: { id: string; message: string; default?: string; maxLength: number }): Promise<string>;
  select<T extends string>(q: { id: string; message: string; choices: Choice<T>[]; default?: T }): Promise<T>;
}
export class PromptCancelled extends Error {}        // the adapter maps inquirer's cancel error to this
export function createInquirerPrompter(): Prompter;

// cli/commands/init.ts
export interface InitOptions { dir?: string; yes?: boolean; dryRun?: boolean; targets?: string; gate?: string;
  name?: string; description?: string; audience?: string; language?: string; framework?: string;
  packageManager?: string; testRunner?: string; experience?: string; outOfScope?: string; conventions?: string }
export interface InitDeps { cwd: string; prompter: Prompter; isTTY: boolean; out: (line: string) => void; version: string;
  fs?: Partial<WriteOps> }   // (changed after review) tests only: replace mkdir / writeFile / rename / rm to make a write fail at a chosen step
export function runInit(options: InitOptions, deps: InitDeps): Promise<number>;   // returns the exit code; never calls process.exit

// cli/init-fs.ts (changed after review): the file-reading and writing helpers of init.ts
export interface WriteOps { mkdir; writeFile; rename; rm }            // node:fs/promises functions, replaceable for tests
export type ReadResult = Existing & { why?: "not-utf8" | "too-large" | "not-a-file" | "unsafe-path" | "unreadable" };  // `other` carries why
export async function resolveRoot(dir: string): Promise<string>;      // realpath, once
export async function readExisting(fsRoot: string, relPath: string, maxBytes: number): Promise<ReadResult | undefined>;
export async function writeAtomic(fsRoot: string, relPath: string, content: string, expected: string | undefined, ops: WriteOps): Promise<"written" | "changed">;
export async function applyPlan(fsRoot, plan, existing, before, out, overrides?): Promise<{ labels: Map<PlannedWrite, string>; failed: boolean }>;  // writes the plan, manifest last; partial manifest on an error

// cli/init-questions.ts (changed after review): the answer logic that used to be in init.ts
export function answersWithoutQuestions(known: KnownAnswers): InitAnswers;   // --yes (1.3): never the detected description
export function askEverything(known, gateFlag, gateDefault, out): Promise<{ answers: InitAnswers; gateMode: GateMode }>;   // askText / askChoice / askSuggestions inside
export function withUndecided(answers: InitAnswers): InitAnswers;
```
`src/index.ts` builds the commander program, calls `runInit` with `process.cwd()`, the inquirer prompter, `process.stdin.isTTY === true`, `console.log` and the version from `package.json`, then sets `process.exitCode`.

## Checklist (req 2.1-2.7)
| # | id | Question | Req. | Kind | Max | Detect | `--yes` default | IDK suggestions (first = recommended) |
|---|---|---|---|---|---|---|---|---|
| 1 | projectName | Project name? | yes | text | 80 | `package.json` name, else folder name | folder name (`detected`) | none |
| 2 | description | What does it do, in one sentence? | yes | text | 200 | `package.json` description (**changed after review:** only the default answer of the question; `--yes` never uses it, requirements 1.3 and open question 46) | none | "Decide later" only |
| 3 | audience | Who will use it? | yes | text | 120 | none | none | "Just me, a learning project"; "Classmates or a bootcamp cohort"; "Public users on the web" |
| 4 | language | Main language? | yes | choice `TypeScript`, `JavaScript` | - | `tsconfig.json` in root or `typescript` in deps -> TypeScript; else `package.json` present -> JavaScript | none | TypeScript ("types catch mistakes before you run the code"); JavaScript ("nothing to compile, fewer files") |
| 5 | framework | Main framework? | yes | choice + "Other" text (60) | 60 | first dep found in order `next`, `react`, `vue`, `svelte`, `express`, `fastify`, `hono`, `commander` -> `Next.js`, `React`, `Vue`, `Svelte`, `Express`, `Fastify`, `Hono`, `Node.js CLI` | none | "React + Vite (web page)"; "Express (HTTP API)"; "Node.js CLI"; "None (a plain library)" |
| 6 | packageManager | Package manager? | yes | choice `npm`, `pnpm`, `yarn`, `bun` | - | lockfile: `package-lock.json` npm, `pnpm-lock.yaml` pnpm, `yarn.lock` yarn, `bun.lock` / `bun.lockb` bun; several -> first in that order | `npm` | npm ("comes with Node, nothing to install"); pnpm ("faster, saves disk space") |
| 7 | testRunner | Test runner? | yes | choice `vitest`, `jest`, `node:test`, `none` | - | `vitest`, then `jest`, then `mocha` (-> stored as `mocha`, shown as detected) in deps | none | vitest ("fast, works with TypeScript and ESM out of the box"); node:test ("built into Node, no dependency"); jest |
| 8 | experience | Your coding experience? | yes | choice `beginner`, `intermediate`, `experienced` | - | none | `beginner` | none |
| 9 | outOfScope | Anything the AI must not build? (optional) | no | text | 200 | none | none | none |
| 10 | conventions | Extra rules for the AI? (optional) | no | text | 200 | none | none | none |

Then, outside the checklist: gate mode (`strict` default, choices `strict`, `soft`, `off` with one-line descriptions).
"Deps" means the keys of `dependencies` and `devDependencies` of a `package.json` that is a JSON object; anything else is ignored. Choice flags are matched case-insensitively against the item's choices (`--language typescript` -> `TypeScript`); an unknown value for a choice item is a usage error (1.6), except `framework`, which accepts any text up to 60 characters.

**`evaluateChecklist`**: `answered(id) = answers[id] !== undefined && answers[id].source !== "undecided"`. `percent = Math.floor(90 * reqDone / 8 + 10 * optDone / 2)`. `missingRequired` and `undecided` follow `CHECKLIST` order. `complete = missingRequired.length === 0`. Each required item is worth 11.25 points and both optional items together 10, so `complete === (percent >= 90)` always (P1).

**`cleanAnswerText`**: replace `[\u0000-\u001f\u007f-\u009f\u2028\u2029]` with a space; repeat `replaceAll("<!--", "")` and `replaceAll("-->", "")` until neither occurs; collapse `\s+` to one space; trim; cut to `maxLength` code points and trim again. The final trim and the loop make it idempotent (P2). The CLI cleans before validation; the schema re-checks (no control characters, no `<!--`/`-->`, length) so `renderInitFiles` can trust its input.

## Generated files (req 4.x)
| Path | Unit kind | Target | Template id |
|---|---|---|---|
| `.kiro/steering/seance-project.md` | file | kiro | `steering-project` |
| `.kiro/steering/seance-security.md` | file | kiro | `steering-security` |
| `.kiro/steering/seance-learning.md` | file | kiro | `steering-learning` |
| `.kiro/hooks/seance-sync.json` | file | kiro | `hook-sync` |
| `.kiro/hooks/seance-dependency-guard.json` | file | kiro | `hook-guard` |
| `.kiro/seance/dependency-guard.mjs` | file | kiro | `guard-script` |
| `.kiro/agents/seance-tutor.json` | file | kiro | `agent-tutor` |
| `AGENTS.md` (rules block) | block | agents-md | `agents-rules` |
| `PROJECT.md` | create-only | always | - |
| `.seance/config.json` | data | always | - |
| `.seance/manifest.json` | written by `planInit` | always | - |

Value placeholders: an undecided item renders as `not decided yet`; an unset optional item makes its line disappear. `{audit}` and `{pin}` come from the package manager (undecided -> npm):

| PM | `{pin}` | `{audit}` |
|---|---|---|
| npm | `npm install --save-exact <pkg>` | `npm audit` |
| pnpm | `pnpm add --save-exact <pkg>` | `pnpm audit` |
| yarn | `yarn add --exact <pkg>` | `yarn npm audit` |
| bun | `bun add --exact <pkg>` | `bun audit` |

**`seance-project.md`** (front matter `inclusion: always`): `# Project: {projectName}`, then bullets: What, For, Stack (`{language}; {framework}; package manager {pm}; tests: {testRunner}`), Out of scope (if set), Extra rules (if set), "Read PROJECT.md first instead of scanning the repo, and update it after each task.", and, when anything is undecided, "Not decided yet: {labels}. Ask the user before work that depends on these."
**`seance-security.md`**: `# Security rules (written by Seance)` and the 4.6 bullets, with `{pin}` and `{audit}`, ending "When the Seance dependency guard blocks a command, ask the user. Do not retry it another way and do not edit the allow list yourself."
**`seance-learning.md`**: `# Working with a {experience} developer (written by Seance)`; bullets: ask clarifying questions until the information the task needs is complete, and state assumptions; explain every change in plain words (what, why, which concept); prefer code the user can read, no unrequested refactors; after each task, suggest `seance quiz`. `beginner` adds "Define each new term the first time you use it."; `experienced` replaces the explanation bullet with "Explain only non-obvious choices."
**AGENTS.md block body**: `## Rules for AI agents (written by Seance)` and the bullets of the three steering files without front matter, in the order project, security, learning. `newFile` = `# AGENTS.md\n\n` + `RULES_START` + `\n` + body + `RULES_END` + `\n`.
**`PROJECT.md`**: headings `# PROJECT.md: {projectName}`, the two "Agents: read this file first" quote lines (as in this repo), `## What it is`, `## Who it is for`, `## Tech stack`, `## Tasks` (empty table `| # | Task | Status |`), `## Key decisions` (`- (add decisions here)`), then `AUTO_START`, `autoBody` = `_Filled by \`seance sync\` after each Kiro task._`, `AUTO_END`.
**Hook files** (JSON via `JSON.stringify(value, null, 2) + "\n"`):
```json
{ "version": "v1", "hooks": [ { "name": "Seance sync", "trigger": "PostTaskExec",
  "description": "Updates the auto section of PROJECT.md and saves a quiz on the change after each spec task.",
  "action": { "type": "command", "command": "npx --no-install seance sync" }, "timeout": 120 } ] }
{ "version": "v1", "hooks": [ { "name": "Seance dependency guard", "trigger": "PreToolUse", "matcher": "shell",
  "description": "Blocks shell commands that add packages until the user approves them.",
  "action": { "type": "command", "command": "node .kiro/seance/dependency-guard.mjs" }, "timeout": 10 } ] }
```
Commands run in the project root (Kiro hooks reference), so the relative script path works in PowerShell, cmd, bash and zsh.
**Tutor agent**: `{ name: "seance-tutor", description, prompt, tools: ["read", "@seance"], includeMcpJson: true, resources: ["file://PROJECT.md"], permissions: { rules: [{ capability: "fs_write", match: ["**"], effect: "deny" }] }, welcomeMessage: "Seance tutor. Ask me to quiz you on the latest change." }`. Prompt (one string): role (tutor for a `{experience}` developer on `{projectName}`; never writes or changes code), the four tool names and when to use each, the fallback of req 8.2, "ask one question at a time and wait for the answer", "let the user try before you explain the answer".

## Dependency guard (req 7.x)
**`classifyShellCommand(command, allow)`**
**(changed after review: steps 1, 2, 3, 4 and 5 below replace the first version; requirements 7.7-7.11 and open questions 43-45)**
1. **(changed after re-review: two readings, escapes and continuations; requirements 7.7, 7.7a and open questions 43a and 48)** `classifyShellCommand` calls `splitSegments(command, shell)` twice, with `shell` = `"posix"` and `"powershell"`, checks the segments of both and blocks when either blocks (`packages` = posix entries first, then the ones only the PowerShell reading found, deduplicated). `splitSegments` is a single left-to-right scan that tracks `'` and `"` quotes. Outside quotes these end a segment: `&&`, `||`, `;`, `|`, `\n`, `\r`, `(`, `)`, `{`, `}`, a lone `&`, and (posix reading only) the backtick. A `$` at the end of the current token when `(` arrives is dropped (`$(`). An `&` is **not** a separator when the character before it is `>` or `<` or the character after it is `>` (`2>&1`, `>&2`, `<&3`, `&>log`, `&>>log`); it then belongs to the token. Inside a segment, split on whitespace outside quotes and drop the quote characters. Escapes and continuations, per reading (a "line break" is `\n` or `\r\n`):

   | | posix reading | powershell reading |
   |---|---|---|
   | `\` + line break, outside quotes | both dropped, the word goes on (`np\<LF>m` = `npm`) | the `\` is dropped, the line break ends the segment |
   | backtick + line break, outside quotes | the backtick ends the segment (substitution) | both dropped, ends the word, the segment goes on |
   | `\` + one of space, tab, `'`, `"`, `\`, `;`, `\|`, `&`, `(`, `)`, `{`, `}`, `<`, `>`, `$`, backtick, outside quotes | the second character is part of the word, nothing else happens | `\` is an ordinary character |
   | `\` + any other character, outside quotes | both kept (`C:\nodejs\npm.cmd`) | both kept |
   | backtick + any other character, outside quotes | the backtick ends the segment | the second character is part of the word (a trailing backtick is dropped) |
   | inside `"..."`: `\"`, `\\`, `\$`, `` \` `` | the second character is part of the word | `\` is ordinary |
   | inside `"..."`: `\` + line break / backtick + line break | `\` + line break dropped / backtick is ordinary | backtick + line break dropped / `\` is ordinary |
   | inside `"..."`: backtick + any other character | backtick is ordinary | the second character is part of the word |
   | inside `'...'` | no escapes | no escapes |
   | **(changed after final review)** `#` at the start of a word, outside quotes | comment up to the next `\n` or `\r`; the line break is read next and ends the segment | same |
   | **(changed after final review)** `<#` at the start of a word, outside quotes | an ordinary word character (no block comments) | block comment through the first `#>` after it, or to the end of the text |
   | **(changed after final review)** `$'` outside quotes | ANSI-C string: `\'` gives `'`, `\\` gives `\`, an unescaped `'` closes it; other `\` kept | `$` is an ordinary character, `'` opens a normal string |
   | **(changed after final review)** a lone `\r` | ends the segment (as before) | a line break like `\n`: continuation after a backtick, dropped `\` before it, dropped inside `"..."` after a backtick |

   **(changed after final review; requirements 7.7b and open question 50)** "Start of a word" = the current token is empty and no quote has opened in this word. `splitSegments` keeps one flag `quotedWord` for that (set when a quote opens, cleared when the token ends). A comment is skipped by moving the scan to the character before the next `\n` or `\r`. `lineBreakLength(command, index, posix)` returns 1 for a lone `\r` when `posix` is false. Quote state `"$'"` (posix only) has its own branch: `\'` and `\\` append the second character and skip it; any other character is appended as it is.

   Why two readings: the table's two columns disagree on the same text, and the command may come from either shell (open question 48). Edit both copies: this logic is duplicated in `DEPENDENCY_GUARD_SCRIPT`, P10 checks that they agree.
2. Per segment, find the program by skipping, repeatedly and in any order, the leading tokens that are:
   - `/^[A-Za-z_][A-Za-z0-9_]*=/` (assignment); the word `!`; a shell keyword `if`, `then`, `elif`, `else`, `do`, `while`, `until` (exact, lower case);
   - a wrapper `command`, `time`, `nohup`, `exec`, `builtin`, `noglob` (matched like a program name, so `/usr/bin/time` counts) followed by its flags: every token that starts with `-` (none takes a value);
   - **(changed after re-review)** `nice` followed by flags (value flags `-n --adjustment`; `-5` is a flag without a value); `timeout` followed by flags (value flags `-k -s --kill-after --signal`) and then exactly one more word, the duration; `stdbuf` followed by flags (value flags `-i -o -e --input --output --error`); `ionice` followed by flags (value flags `-c -n -p -P -u --class --classdata --pid --pgid --uid`). A short cluster such as `-oL` or `-n5` is read like getopt. `nice`, `timeout` and `stdbuf` were checked against GNU coreutils 8.32 (`--help` and a run each); `ionice` is not installed here (util-linux man page). `xargs` is not handled (the names arrive on stdin).
   - `sudo` followed by flags; value flags (the next token is the value, or the rest of the token when it is a short cluster like `-uroot`; in a cluster such as `-Eu bob` the value flag must be the last letter to take the next token): `-u -g -h -p -C -D -R -T -r -t -U --user --group --host --prompt --close-from --chdir --chroot --command-timeout --role --type --other-user`; `--` ends the flags;
   - `env` followed by flags; value flags `-u -C -S --unset --chdir --split-string`.
   Program = last path part of the first token left (split on `/` and `\`), lower-cased, with a trailing `.cmd`, `.exe` or `.ps1` removed.
3. Sub-command = the first positional token after the program (tokens that are not flags, not the value of a value flag, not redirections). For `yarn` the positional list first drops any leading `global`, and, when it then starts with `workspace`, that word and the workspace name that follows it (`yarn global add x`, `yarn workspace web add x`).
   - **(changed after re-review)** For `yarn`, when the positional list then starts with `workspaces foreach`, the sub-command is the first `add` after them and the specs follow it (`yarn workspaces foreach -A add x`, `yarn workspaces foreach --include web -pt add x`); a foreach without an `add` (`run`, `exec`, ...) allows. Flag values before the `add` are read as words, which never hides it.
   - **(changed after re-review, requirements 7.12 and open question 49)** The install-verb table, per package manager. Names from the npm 11.0.0 `cmd-list.js` after `abbrev`, each checked by running npm's `deref`:

     | Program | Sub-commands that add packages |
     |---|---|
     | `npm` | `install`, `i`, `in`, `ins`, `inst`, `insta`, `instal`, `isnt`, `isnta`, `isntal`, `isntall`, `add` |
     | `npm` (link) | `link`, `lin`, `ln` |
     | `npm` (install-test) | `install-test`, `install-tes`, `install-te`, `install-t`, `it` |
     | `npm` (install-ci-test) | `install-ci-test`, `install-ci-tes`, `install-ci-te`, `install-ci-t`, `install-ci-`, `install-ci`, `clean-install-test`, `clean-install-tes`, `clean-install-te`, `clean-install-t`, `clean-install-`, `cit`, `sit`, `si` |
     | `pnpm` | `add`, `install`, `i`, also after `recursive`, `multi` or `m` (`pnpm m add x`); `pnpm -r add x` needs nothing new, the flag is skipped |
     | `yarn` | `add` |
     | `bun` | `add`, `a`, `install`, `i` |

     For `pnpm`, any number of leading `recursive`, `multi`, `m` words are skipped first (like `global` for yarn), then the sub-command is read. `pnpm recursive run build` and other sub-commands after them allow. Not in the table, by decision: `npm init`, `npm create`, `pnpm create`, `bun create`, `bun x`, `npx` (requirements 16), and the camelCase spelling `installTest`. `npm ci x` stays allowed; `npm cit x` blocks to be safe, although npm 11 ignores the names (open question 49 b).
   - Anything else -> the segment allows.
4. Flags and redirections between the program and the end of the segment: a token that starts with `-` is a flag; if it is a value flag **of that package manager** the next token is its value and is skipped (a `--flag=value` token is one token). Value flags, from the tools' own help (requirements open question 45):
   - `npm`: `-w --workspace --prefix -C --registry --tag --cache --omit --include --loglevel --install-strategy --before --otp --userconfig --save-prefix` and (added after re-review, checked in the local npm 11.0.0 definitions) `--fetch-retries --fetch-retry-mintimeout --fetch-retry-maxtimeout --fetch-timeout`.
   - `pnpm`: `-C --dir --filter -F --filter-prod --reporter --loglevel --store-dir --virtual-store-dir --modules-dir --lockfile-dir --global-dir --hoist-pattern --public-hoist-pattern --network-concurrency --child-concurrency --changed-files-ignore-pattern --test-pattern --package-import-method --registry`. For pnpm `-w` and `--workspace` take no value.
   - `yarn`: `--cwd`. `bun`: `--cwd --backend --registry`. (Only the names Vedant gave; yarn and bun are not installed here to check.)
   A redirection token (`/^([0-9]*[<>]|&>)/`) is skipped, and when it is only the operator (`/^(?:[0-9]*(?:>>?&?|<{1,3}&?)|&>>?)$/`) the next token is skipped too (open question 29). A flag a package manager has but the list lacks is read as taking no value, so its value is read as a package spec and the command blocks: gaps in a list cause false blocks, never bypasses.
5. Specs = the positional tokens after the sub-command. No spec -> allow (lockfile install). Each spec is classified in this order:
   1. **Local path** -> ignored (allowed): matches `/^(\.{1,2}([\\/]|$)|\/|~[\\/]|[A-Za-z]:[\\/]|file:)/` (`~/x` and `~\x` added after re-review), or is `name@file:...`.
   2. **Non-registry** -> blocked as written, whatever `allow` says: starts with a URL scheme `/^[A-Za-z][A-Za-z0-9+.-]*:/` (`https:`, `git+https:`, `github:`, `npm:`), or has a name part that contains `/` without starting with `@` (`owner/repo`), or has a scoped name that is not exactly `@scope/name`, or a version part with a character outside `[A-Za-z0-9.*^~<>=|+_ -]` (`zod@npm:evil`, `zod@github:evil/repo`, `git@github.com:x/y.git`).
   3. **Registry spec** -> its name: if it starts with `@`, the part before the second `@` (if any); else the part before the first `@`.
6. Blocked = registry names not in `allow` (exact), plus every non-registry spec. Verdict `block` with the blocked entries when any segment has one, in first-seen order, deduplicated; else `allow` with `packages: []`. **(changed after re-review)** "Any segment" means any segment of either reading (step 1); the entries of the posix reading come first.

**`guardMessage(packages)`** (stderr, one paragraph): `Seance dependency guard blocked this command because it adds: <names joined by ", ">. Ask the user first: say what each package does, why it is needed, its weekly downloads and when its version was published (avoid versions from the last 7 days). If the user agrees, they run the command in their own terminal or add the names to dependencyGuard.allow in .seance/config.json. Do not try another way to install it.`

**`DEPENDENCY_GUARD_SCRIPT`**: a template string in `dependency-guard.ts` holding plain JS: a header comment (purpose, "written by seance init, safe to delete together with .kiro/hooks/seance-dependency-guard.json"), `readStdin` (collect chunks until end, 100 KB or 3 s, whichever comes first), `readAllow` (read `.seance/config.json` under the hook's working folder, at most 256 KB, `JSON.parse` in try/catch, keep the array only if every entry is a string), the same `classify` steps as above, then `process.stderr.write(message)` + `process.exitCode = 2` or `process.exitCode = 0`. The whole body is wrapped in try/catch that sets exit code 0. It reads `tool_input.command` and also `toolArgs.command` (older IDE payload spelling).

## Write planning (req 5.x, 6.x)
**`normaliseForHash`**: drop every leading `\uFEFF` (`/^\uFEFF+/`); replace every run of CRs before an LF with one LF (`/\r+\n/g`, so it is idempotent; requirements open question 26). **`contentHash`**: `fnv1a32:` + `fnv1a32(normalised).toString(16).padStart(8, "0")`.

**`decideFileWrite(existing, record, newContent)`**
| existing | record | hash(existing) vs record | new vs existing (normalised) | Action |
|---|---|---|---|---|
| none | any | - | - | `create` |
| `other` | any | - | - | `skip-foreign` |
| file | none | - | - | `skip-foreign` |
| file | yes | differ | - | `skip-edited` |
| file | yes | equal | equal | `unchanged` |
| file | yes | equal | differ | `update` |

**`planInit(units, existing, manifest)`**: for each unit in order:
- `file`: `decideFileWrite`; `create`/`update` -> write `content`, new record `{ kind: "file", hash: contentHash(content), template, templateVersion: TEMPLATE_VERSION }`.
- (Details in requirements open question 31: the block record hashes `"\n" + body`; records of paths not rendered this run are kept and trimmed to 50; keys are sorted.)
- `block` (`AGENTS.md`): missing file -> `create` with `newFile`; `other` -> `skip-foreign`; else `findBlock(RULES_*)`: `missing` -> `append-rules` with `appendBlock`; `malformed` -> `skip-broken-markers` + warning; `ok` -> `decideFileWrite({ type: "file", content: body }, manifest.records["AGENTS.md#rules"], "\n" + body)`, and `update` writes `replaceBlockBody`. The record key is `AGENTS.md#rules` and hashes the block body.
- `create-only` (`PROJECT.md`): missing -> `create`; `other` -> `skip-foreign`; `findBlock(AUTO_*)`: `missing` -> `append-markers`; `malformed` -> `skip-broken-markers` + warning; `ok` -> `unchanged`. No record.
- `data` (config): `create` or `update` when the content differs from the existing file, else `unchanged`. No record (config is data, re-read and merged each run, 3.4).
- Manifest: records per 5.10, then the manifest itself is one more `PlannedWrite` at the end (`create`, `update` or `unchanged` by plain text comparison), so a second identical run writes nothing (P8).

**Appending** (`appendBlock`): `eol = text.includes("\r\n") ? "\r\n" : "\n"`; result = `text` + (text is empty or ends with eol ? "" : eol) + eol + start + eol + body (with `\n` turned into eol) + end + eol. `text` is always a prefix of the result (P5).
**`findBlock`**: count `start` and `end` occurrences; 0 and 0 -> `missing`; exactly 1 and 1 with start before end -> `ok` (body between them, markers excluded); anything else -> `malformed`. `hasAutoSection` keeps its old behaviour (it returns true for some texts `findBlock` calls `malformed`; Task 6 decides whether to switch).

**Config content**: `{ schemaVersion: 1, ...stored config (unknown keys kept), answers, targets, gate: { ...stored gate, mode }, dependencyGuard: { allow: stored allow or [] }, createdWith: stored value or settings.version }` -> `JSON.stringify(…, null, 2) + "\n"`. `createdWith` keeps the first version, so a re-run with a newer CLI is still `unchanged` when nothing else changed.

## CLI flow (`runInit`)
1. Parse options (1.6). Resolve `dir` against `cwd`; `stat` it. Not a TTY and no `--yes` -> exit 1 (1.4).
2. Read the snapshot: resolve the root once with `realpath` (**changed after review**, open question 42), `readdir` of the root (names only), `package.json` (cap 1 MB), `.seance/config.json` and `.seance/manifest.json` (cap 256 KB, zod; 3.5, 5.9), and, for each path of the units, check the parent folders with `lstat` (a symlink, junction or non-folder -> `other`; a missing one -> absent), then `lstat` + read the file (cap 1 MB; larger, symlink, not a file or **not valid UTF-8** -> `other`; open question 41). Text is decoded with `new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })`.
3. `detectProject`. Build answers per 1.2/1.3 (**changed after review:** with `--yes` the detected `description` is not used); otherwise ask in CHECKLIST order (2.1-2.3), then the gate mode; run `evaluateChecklist` and the second round (2.5). A `PromptCancelled` anywhere -> print `init cancelled, nothing written`, return 130.
4. Clean answers, `InitAnswersSchema.parse`, `renderInitFiles`, `planInit`.
5. `--dry-run` -> print the plan and the checklist percent, return 0.
6. Write each planned write whose action is `create`, `update`, `append-markers` or `append-rules` (**changed after review**, open question 47): check the parents, `mkdir -p` the parent, check the parents again (they must exist now), write `<path>.seance-tmp-<pid>-<n>` with flag `wx`, check the parents again, check the target (absent for `create`; for `update` and the appends its content still equals what was read), `rename` over the target. Writing and renaming are in one `try`; on any error or a changed target the temporary file is removed first. A changed target is reported `skipped (changed during init)` and its record goes back to the earlier one. Manifest last. On an error: write the manifest (through the same function and checks, and not over a manifest path that is a symlink or not a regular file) with the records of the writes that succeeded plus the kept records, print `could not write <path>: <error.code>`, return 1.
7. Print the summary (9.4), return 0. With `--yes` the `detected:` line (1.8) comes right after the first line.

**Summary tips** (printed after the file list): "Commit `.kiro/`, `AGENTS.md`, `PROJECT.md`, `.seance/config.json` and `.seance/manifest.json`. Do not commit `.seance/state.json`." / "The sync hook calls `seance sync`; install Seance in this project so `npx --no-install seance` finds it." / with skipped edited files: "Delete a skipped file and re-run `seance init` to get the new version." / with undecided items: "Run `seance init` again to answer: <labels>." **(changed after review)** With `--yes` and an undecided description: "The description was not taken from package.json with --yes. Set it with `--description \"...\"` or run `seance init` without --yes." (only when a description was detected; otherwise the general line above covers it).

## Error handling
Usage and config errors: exit 1 with one line, nothing written. Prompt cancel: exit 130. Write errors: exit 1 after partial manifest (9.3). Core functions throw `RangeError` only on programming errors (`replaceBlockBody` on a non-`ok` text, `appendBlock` on a non-`missing` text); `planInit` never calls them in those states. No stack traces in normal output.

## Correctness properties (fast-check, `numRuns` 100 unless stated)
Generators: `arbAnswers` = for each id either missing, `undecided`, or a valid value with a random non-undecided source (text items: `fc.string` up to 2x max length, then cleaned; choice items: `fc.constantFrom(choices)`); `arbSettings` = non-empty subset of targets, any gate mode, version `"0.0.0-test"`; `arbExisting` = for each unit path: absent, `other`, random text, the rendered content (CRLF or LF), or rendered content plus an edit; `arbManifest` = for each path: no record, a record matching the existing content, or a random record; `arbCommand` = 1-3 segments joined by a random separator, each a random program (`npm`, `NPM.cmd`, `C:\\nodejs\\npm.cmd`, `pnpm`, `yarn`, `bun`, `git`, `node`), optional env prefix, a random sub-command (install verbs and others), random flags (with and without values) and 0-3 package specs from a pool (`zod`, `@scope/pkg@1.2.3`, `react@19`, `left-pad`). **(changed after review)** The generator also produces: prefix chains of `sudo`, `sudo -E`, `sudo -u bob`, `env`, `env -i`, `env -u NAME`, the wrappers and `!`; value flags taken from the list of the generated package manager, in the `--flag value` and `--flag=value` forms; redirections (`2>&1`, `>out.log`, `> out.log`, `2>/dev/null`, `&>log`, `>&2`) before the sub-command, between specs and at the end; quoted programs and specs; the yarn forms `global add` and `workspace web add`; a wrapper around a whole segment: `(...)`, `{ ...; }`, `echo $(...)`, backticks, `if true; then ...; fi`; and specs that are non-registry (`zod@npm:evil`, `github:x/y`, `x/y`, `https://example.com/x.tgz`, `git+https://example.com/x.git`) or local (`./x`, `../x`, `/abs/x`, `C:\\x`, `file:../x`). The generator returns the blocked entries with a flag `always` for non-registry specs; P9 expects them blocked also when every name is allowed. **(changed after re-review)** The generator also produces: the wrappers `nice`, `nice -n 5`, `nice -5`, `nice --adjustment=5`, `timeout 60`, `timeout -k 5 60`, `stdbuf -oL`, `stdbuf -o L -e 0`, `ionice -c 3`, `ionice -c3 -n 7` in the prefix chains; the yarn forms `workspaces foreach -A add` and `workspaces foreach --include web -pt add` (and `workspaces foreach -A run` as a non-install); the specs `~/x` and `~\x` (local); the four npm `--fetch-*` value flags; and a **line continuation** at one random word break of a segment, written ` \<LF>  `, ` \<CRLF>  `, `` ` ``+`<LF>  ` or `` ` ``+`<CRLF>  ` (the break is always after a space, so `\` is never glued to a spec). Both readings must give the same packages for it, so P9 still holds; when the continuation is a backtick one, the posix reading sees only the part before it and the PowerShell reading sees all, so P9 compares the set instead of the order for that case (open question 48). **(changed after re-review)** The generator also writes the verbs `link`, `ln`, `lin`, `install-test`, `install-t`, `it`, `install-ci-test`, `cit`, `sit` for `npm` and `recursive add`, `multi add`, `m add`, `-r add`, `recursive install` for `pnpm` as install verbs, and `recursive run` as a non-install. **(changed after final review)** The generator also writes: the program `$'npm'` in bash-style commands only (the posix reading finds the install, PowerShell reads `$npm` and finds nothing, so the union is the expected set; in a PowerShell-style command the backtick continuation would make the posix reading lose it, and that command is not valid bash anyway); the spec `zod#x` (a registry name containing `#`; it joins the allow-list pool); and, after any segment, an optional trailing comment (`# note`, `# don't stop`, `# say "hi`, `# npm i evil`, `# a ; npm i evil`, a comment ending in a backslash or a backtick, one holding `$(npm i evil)`), after which the next separator is forced to be `\n` or `\r\n`. P9 and P10 therefore check that nothing inside a comment is read and that the line break still starts the next segment.

| # | Property | Req |
|---|---|---|
| P1 | For any `arbAnswers`: `percent` is an integer in [0, 100]; `complete === (percent >= 90) === (missingRequired.length === 0)`; answering one more item (undecided -> user) never lowers `percent`. | 2.4, glossary |
| P2 | For any string and max length: `cleanAnswerText` has no character in the control set, no `<!--` or `-->`, at most `maxLength` code points, no leading/trailing space, and `clean(clean(x)) === clean(x)`. | 3.1 |
| P3 | For any `arbAnswers` and `arbSettings`, `renderInitFiles` is deterministic; every path is in the table above and matches the targets; every content uses `\n` only and ends with `\n`; every JSON unit parses; steering files total <= 60 lines and the block body <= 50 lines. | 4.1-4.5 |
| P4 | For any answers, rendered `PROJECT.md` has exactly one `AUTO_START` and one `AUTO_END` (in that order), the `newFile` of AGENTS.md exactly one rules pair, and no Markdown unit has a line starting with `---` after its front matter or a line `#` that is not from the template (answers cannot add headings). | 4.9, 6.1, 6.5 |
| P5 | For any text in `missing` state and any body: `text` is a prefix of `appendBlock(...)`, and `findBlock` on the result is `ok` with that body (after eol normalisation). For any text in `ok` state: the text before `bodyStart` and after `bodyEnd` is unchanged by `replaceBlockBody`, and replacing with the same body twice equals once. | 6.2, 6.6, 6.7 |
| P6 | For any text: `contentHash(text) === contentHash(text with every "\n" replaced by "\r\n")` and `contentHash("\uFEFF" + text) === contentHash(text)`; `normaliseForHash` is idempotent. | glossary, 5.7 |
| P7 | For any `arbExisting` and `arbManifest`: every `PlannedWrite` with action `create` targets an absent path; every `update` targets a path whose existing hash equals its manifest record; `append-*` results start with the existing text; no write targets a path in `other` state; `skip-*` writes have no `content`. | 5.2-5.6, 6.2-6.8 |
| P8 | Idempotence: for any answers, settings, `arbExisting`, `arbManifest`: apply plan 1 to the map (writes replace contents), then plan 2 with the new manifest has every action in `unchanged`, `skip-edited`, `skip-foreign`, `skip-broken-markers` and no content changes. | 5.8 |
| P9 | `classifyShellCommand` never throws on `fc.string()` (also 10 000 chars); for `arbCommand` the verdict is `block` iff some segment is an install of at least one name not in `allow` or of a non-registry spec, and `packages` equals the expected entries (computed by the generator) in order, without duplicates; adding every name to `allow` gives `allow` unless the command has a non-registry spec, which stays blocked (changed after review). | 7.3, 7.4, 7.7-7.11 |
| P10 | Differential, `numRuns` 30: write `DEPENDENCY_GUARD_SCRIPT` to a temp folder (with a random `.seance/config.json` allow list), run it with `node` and the event JSON `{ hook_event_name: "PreToolUse", tool_name: "execute_pwsh", tool_input: { command } }` on stdin for `arbCommand`: exit code is 2 iff `classifyShellCommand` blocks, and stderr equals `guardMessage(packages)` when it blocks and is empty otherwise. | 7.2, 13 (open question) |
| P11 | `detectProject` never throws for `fc.string()` as `packageJson` and any `rootNames`; it is deterministic; every value it returns for a choice item is one of that item's choices (framework: one of the 8 mapped names). | 2.7 |

## Example tests
- **E1 Checklist** (`init-checklist.test.ts`): all 8 required answered, no optional -> `{ percent: 90, complete: true, missingRequired: [] }`; 7 required (no `audience`) + both optional -> `percent: 88` (78.75 + 10), `complete: false`, `missingRequired: ["audience"]`; all 10 -> 100; nothing -> 0 with all 8 required missing in table order; 8 required + 1 optional -> 95.
- **E2 Clean**: `cleanAnswerText("  My\napp <!-- x -->  ", 80)` -> `"My app x"`; `cleanAnswerText("<!<!---->--", 80)` -> `""` (the removal loop must repeat until no marker is left). A 300-character description is cut to 200.
- **E3 Detect** (`init-detect.test.ts`): `{ name: "todo", devDependencies: { vitest: "5.1.1", typescript: "7.0.2" }, dependencies: { react: "19.0.0" } }` with root `["package.json", "package-lock.json", "tsconfig.json"]` -> `{ projectName: "todo", language: "TypeScript", framework: "React", packageManager: "npm", testRunner: "vitest" }`; `packageJson: "{"` and folder `demo` -> `{ projectName: "demo" }`; `pnpm-lock.yaml` + `yarn.lock` -> `pnpm`.
- **E4 Guard** (`dependency-guard.test.ts`, each also run through the real script):

| Command | allow | Verdict | packages |
|---|---|---|---|
| `npm install` | [] | allow | [] |
| `npm ci` | [] | allow | [] |
| `npm install --save-exact` | [] | allow | [] |
| `npm install zod` | [] | block | `["zod"]` |
| `npm i -D vitest@5.1.1` | [] | block | `["vitest"]` |
| `cd web && pnpm add react react-dom` | [] | block | `["react", "react-dom"]` |
| `yarn add @scope/pkg@1.2.3` | [] | block | `["@scope/pkg"]` |
| `npm install -w packages/cli commander@15.1.0` | [] | block | `["commander"]` |
| `npm install -w packages/cli` | [] | allow | [] |
| `C:\nodejs\NPM.cmd install zod` | [] | block | `["zod"]` |
| `CI=1 npm i zod; npm i zod` | [] | block | `["zod"]` |
| `npm ci&&bun add hono` | [] | block | `["hono"]` |
| `npm install zod` | `["zod"]` | allow | [] |
| `npm run install-deps` | [] | allow | [] |
| `echo "npm install zod"` | [] | allow | [] |
| `git commit -m "npm i x"` | [] | allow | [] |
| `npx -y create-vite` | [] | allow | [] (open question 4) |
| **(changed after review: rows below)** | | | |
| `yarn global add x` | [] | block | `["x"]` |
| `yarn workspace web add react` | [] | block | `["react"]` |
| `sudo -E npm i x` | [] | block | `["x"]` |
| `sudo -u bob npm i x` | [] | block | `["x"]` |
| `sudo -Eu bob npm i x` | [] | block | `["x"]` |
| `env -i npm i x` | [] | block | `["x"]` |
| `env -u NAME npm i x` | [] | block | `["x"]` |
| `command npm i x`, `time npm i x`, `nohup npm i x`, `exec npm i x`, `builtin npm i x`, `noglob npm i x`, `! npm i x` (one row each) | [] | block | `["x"]` |
| `(npm i x)` | [] | block | `["x"]` |
| `{ npm i x; }` | [] | block | `["x"]` |
| `echo $(npm i x)` | [] | block | `["x"]` |
| `` echo `npm i x` `` | [] | block | `["x"]` |
| `if true; then npm i x; fi` | [] | block | `["x"]` |
| `npm i 2>&1 zod` | [] | block | `["zod"]` |
| `npm i zod &>log` and `npm ci >&2` | [] | block / allow | `["zod"]` / [] |
| `npm i zod@npm:evil` | `["zod"]` | block | `["zod@npm:evil"]` |
| `npm i zod@github:evil/repo` | `["zod"]` | block | `["zod@github:evil/repo"]` |
| `npm i git+https://example.com/x.git` | [] | block | `["git+https://example.com/x.git"]` |
| `npm i https://example.com/x.tgz` | [] | block | `["https://example.com/x.tgz"]` |
| `npm i github:x/y` | [] | block | `["github:x/y"]` |
| `npm i x/y` | [] | block | `["x/y"]` |
| `npm i ./x`, `npm i ../x`, `npm i /abs/x`, `npm i C:\x`, `npm i file:../x`, `npm i zod@file:../x` (one row each) | [] | allow | [] |
| `npm install --omit dev`, `npm install --loglevel error`, `npm install --install-strategy hoisted`, `npm install ./local-pkg` (one row each) | [] | allow | [] |
| `npm i --registry=https://r.example zod` | [] | block | `["zod"]` |
| `pnpm install --reporter silent`, `pnpm install --filter web` | [] | allow | [] |
| `pnpm add --reporter silent zod` | [] | block | `["zod"]` |
| `bun add --backend hardlink hono` | [] | block | `["hono"]` |
| **(changed after re-review: rows below; `<LF>` is a real line break, `<CRLF>` is `\r\n`)** | | | |
| `npm install -D `` ` ``<LF>vitest `` ` ``<LF>zod` (PowerShell continuation, also with `<CRLF>`) | [] | block | `["vitest", "zod"]` |
| `npm install -D \<LF>vitest \<LF>zod` (bash continuation, also with `<CRLF>`) | [] | block | `["vitest", "zod"]` |
| `npm install \<LF>  --omit dev` and `` npm install ` ``<LF>`  --omit dev` (also with `<CRLF>`) | [] | allow | [] |
| `np\<LF>m i x` (bash joins the word into `npm`) | [] | block | `["x"]` |
| `echo a \<LF>npm i x` (PowerShell runs `npm i x`) and `` echo a `<LF>npm i x `` (bash runs it) | [] | block | `["x"]` |
| `echo \" ; npm i left-pad` and `echo it\'s ; npm i left-pad` | [] | block | `["left-pad"]` |
| `echo "C:\" ; npm i x` (the PowerShell reading ends the string) and `` echo "a `" ; npm i x" `` (the POSIX reading does) | [] | block | `["x"]` |
| `echo "x\\" "; npm i y"` (`\\` inside double quotes; both strings stay closed) | [] | allow | [] |
| `` echo `" ; npm i x `` | [] | block | `["x"]` |
| `git commit -m "a \" ; npm i x"` (harmless in bash; the PowerShell reading blocks it, open question 48) | [] | block | `["x"]` |
| `C:\nodejs\NPM.cmd install zod`, `npm i C:\x`, `npm i ~/x`, `npm i ~\x` | [] | block / allow / allow / allow | `["zod"]`, [], [], [] |
| `nice npm i x`, `nice -n 5 npm i x`, `nice -n5 npm i x`, `nice -5 npm i x`, `nice --adjustment=5 npm i x`, `nice --adjustment 5 npm i x` | [] | block | `["x"]` |
| `timeout 60 npm i x`, `timeout -k 5 60 npm i x`, `timeout -s TERM -k 5 60 npm i x`, `timeout --signal TERM 60 npm i x` | [] | block | `["x"]` |
| `stdbuf -oL npm i x`, `stdbuf -o L -e 0 npm i x`, `stdbuf --output=L npm i x` | [] | block | `["x"]` |
| `ionice -c 3 npm i x`, `ionice -c3 -n 7 npm i x`, `nice ionice -c 3 sudo npm i x` | [] | block | `["x"]` |
| `nice -n 5 npm install`, `timeout 60 npm ci` | [] | allow | [] |
| `yarn workspaces foreach -A add x`, `yarn workspaces foreach --include web -pt add react left-pad` | [] | block | `["x"]`, `["react", "left-pad"]` |
| `yarn workspaces foreach -A run build`, `yarn workspaces foreach -A add` | [] | allow | [] |
| `npm install --fetch-timeout 5000`, `--fetch-retries 3`, `--fetch-retry-mintimeout 1000`, `--fetch-retry-maxtimeout 2000` (one row each) | [] | allow | [] |
| `npm i --fetch-retries 3 zod` | [] | block | `["zod"]` |
| **(changed after re-review, open question 49: rows below)** | | | |
| `pnpm recursive add x`, `pnpm multi add x`, `pnpm m add x`, `pnpm -r add x`, `pnpm recursive install x`, `pnpm m i x`, `pnpm recursive --filter web add -D x` (one row each) | [] | block | `["x"]` |
| `pnpm recursive add`, `pnpm multi add`, `pnpm m add`, `pnpm recursive install`, `pnpm m i`, `pnpm recursive run build`, `pnpm m exec echo` (one row each) | [] | allow | [] |
| `npm link x`, `npm ln x`, `npm lin x`, `npm link x@1.2.3` (one row each) | [] | block | `["x"]` |
| `npm link`, `npm ln`, `npm link ../x`, `npm link .` (one row each) | [] | allow | [] |
| `npm link x` | `["x"]` | allow | [] |
| `npm link github:x/y` | `["x"]` | block | `["github:x/y"]` |
| `npm install-test x`, `npm it x`, `npm install-t x`, `npm install-test x@1.2.3` (one row each) | [] | block | `["x"]` |
| `npm install-test`, `npm it`, `npm it -- --coverage`, `npm install-test --ignore-scripts` (one row each) | [] | allow | [] |
| `npm install-ci-test x`, `npm cit x`, `npm sit x`, `npm si x`, `npm clean-install-test x`, `npm install-ci- x` (one row each) | [] | block | `["x"]` |
| `npm install-ci-test`, `npm cit`, `npm cit --ignore-scripts`, `npm ci x` (one row each; `npm ci x` is unchanged, open question 49 b) | [] | allow | [] |
| `sudo npm link x`, `CI=1 npm it x`, `cd web && pnpm m add x` (one row each) | [] | block | `["x"]` |
| `npm install-c x`, `npm install-cl x` (these are `ci`/`install-clean`, not the test form) | [] | allow | [] |
| **(changed after final review, open question 50: rows below; `<CR>` is a lone `\r`)** | | | |
| `echo hi # don't<LF>npm i x` (the repro), the same with `<CRLF>` and with `<CR>`, `echo hi # c \<LF>npm i x`, `echo hi # c `` ` ``<LF>npm i x`, `echo a;# c<LF>npm i x`, `echo hi # don't<CRLF>npm i x # npm i y` (one row each) | [] | block | `["x"]` |
| `npm install # comment`, `npm install # it's "x`, `# npm i x`, `npm i ./x # npm i y` (one row each) | [] | allow | [] |
| `npm i zod#x` | [] | block | `["zod#x"]` |
| `npm i zod#x` | `["zod#x"]` | allow | [] |
| `echo ''#x ; npm i x` (the `#` is inside a word) | [] | block | `["x"]` |
| `echo a#b ' ; npm i x`, `echo C:\x#y ' ; npm i x` (the `#` is inside a word, so the quote opens and swallows the rest) | [] | allow | [] |
| `echo a <# don't #> ; npm i x`, `echo a <# it's<LF>multi #> ; npm i x` (PowerShell block comment) | [] | block | `["x"]` |
| `echo a<# ' #>b ; npm i x` (`<#` inside a word is not a comment) | [] | allow | [] |
| `echo $'a\'b' ; npm i x`, `echo $'a\\' ; npm i x`, `echo "$'" ; npm i x`, `$'npm' i x` (one row each) | [] | block | `["x"]` |
| `npm i $'zod'` | [] | block | `["zod", "$zod"]` (posix reading `zod`, PowerShell reading `$zod`) |
| `npm i $'zod'` | `["$zod"]` | block | `["zod"]` |
| ``npm i `` ` ``<CR>zod``, ``npm install -D `` ` ``<CR>vitest`` (a lone CR after a PowerShell backtick is a continuation; no `\r` in the name) | [] | block | `["zod"]`, `["vitest"]` |
| ``npm install `` ` ``<CR>--omit dev`` | [] | allow | [] |

  Script-only cases: empty stdin -> exit 0; stdin `not json` -> 0; `{ "tool_input": {} }` -> 0; `{ "toolArgs": { "command": "npm i zod" } }` -> 2; 200 KB of stdin -> 0 (padding fails open, open question 16); `.seance/config.json` with `"allow": "zod"` (not an array) -> `npm i zod` blocks. **(changed after review)** stdin that stays open and never ends -> exit 0 within about 5 s (the 3 s stdin timeout, 7.2).
- **E5 Decide** (`write-plan.test.ts`): the six rows of the `decideFileWrite` table; a file saved by Windows git with CRLF and the recorded LF hash -> `unchanged`.
- **E6 Markers** (`markers.test.ts`): `appendBlock("# Mine\n", RULES_START, RULES_END, "x\n")` -> `"# Mine\n\n<!-- seance:rules:start -->\nx\n<!-- seance:rules:end -->\n"`; `appendBlock("a\r\nb", …, "x\n")` -> `"a\r\nb\r\n\r\n<!-- seance:rules:start -->\r\nx\r\n<!-- seance:rules:end -->\r\n"`; end before start -> `malformed`; two pairs -> `malformed`; `hasAutoSection` tests from Task 1 pass unchanged.
- **E7 Temp-dir run** (`packages/cli/src/commands/init.test.ts`, `fs.mkdtemp`, scripted prompter, version `"0.0.0-test"`):
  - Empty folder, scripted answers for all 10 items and `strict` -> exit 0; `toMatchSnapshot` of the sorted list `{ path, content }` of every file in the folder (11 files).
  - Second run with the same script -> every line `unchanged`; every file byte-identical (compare buffers).
  - Edit `seance-security.md`, change `audience`, re-run -> `seance-security.md` byte-identical and reported `skipped (edited)`; `seance-project.md` `updated` with the new audience; AGENTS.md block updated, text outside it unchanged.
  - Pre-existing `AGENTS.md` = `"# House rules\n- tabs\n"` -> after run it starts with that text and has one rules block; a second run leaves it byte-identical.
  - Pre-existing `PROJECT.md` without markers -> `appended markers`; with a broken pair -> byte-identical + warning; pre-existing `.kiro/steering/seance-project.md` with no manifest -> `skipped (not Seance's)`.
  - `--yes` on a folder with only `package.json` (`{ "name": "demo" }`) and `package-lock.json` -> exit 0, no prompt called (prompter throws if called), percent printed `45`: 4 of 8 required items are answered (`projectName` "demo" and `packageManager` npm detected, `language` detected as JavaScript because a `package.json` exists, `experience` defaults to beginner), so `floor(90 * 4 / 8) = 45`; undecided `description, audience, framework, testRunner` listed in `seance-project.md`. **(changed after review, open question 46)** The same run prints `detected: name "demo", language JavaScript, package manager npm`. A second `--yes` run where the `package.json` also has a `description` gives the same 45 % (4 of 8; before the review it was 5 of 8 = 56 %), prints `description "..." (not used with --yes; pass --description to use it)` in the `detected:` line, and the description text is in no generated file. With `--description "x"` it is used (5 of 8 = 56 %).
  - **(changed after re-review)** The target root is itself a symlink (a `junction` on Windows) to a real folder: the normal run exits 0, writes all 11 files into the real folder, and a second run reports `unchanged` for every file (open question 42). The `detected:` note names the real reason the description is not used: `--description` given, a stored description in `.seance/config.json` used, or neither (1.8); one test each.
  - **(changed after review)** Further cases: a Latin-1 `AGENTS.md` and `PROJECT.md` stay byte-identical, both `skipped (not Seance's)`; a symlinked `.kiro` folder (a `junction` on Windows) makes every Kiro file `skipped (not Seance's)` and nothing is written outside the root; `.kiro/agents` as a regular file makes `seance-tutor.json` `skipped (not Seance's)` and exit 0 (this replaces the old write-failure case); a write failure is made with the `InitDeps.fs` seam (a `writeFile` that creates the temporary file and then throws) -> exit 1, `could not write <path>: <code>`, partial manifest, no `*.seance-tmp-*` left; a folder named `AGENTS.md` or `PROJECT.md` -> `skipped (not Seance's)`; CRLF `AGENTS.md` and `PROJECT.md` get the appended text with `\r\n`; the partial manifest keeps the earlier record of a file whose `update` failed; a target changed between read and rename -> `skipped (changed during init)`; the guard script with stdin left open exits 0 in under 5 s.
  - `isTTY: false` without `--yes` -> exit 1, folder still empty. `--dry-run` -> exit 0, folder still empty. Invalid `.seance/config.json` (`{`) -> exit 1, nothing else written. Prompter throws `PromptCancelled` at question 3 -> exit 130, folder still empty. `--gate maybe` -> exit 1.
  - Write failure **(changed after review)**: with `.kiro/agents` a file the tutor agent is now skipped as foreign (open question 37 and 42), so the write failure is made with the `InitDeps.fs` seam: a `writeFile` that creates the temporary file and then throws for the path of `seance-tutor.json` -> exit 1, `could not write .kiro/agents/seance-tutor.json: <code>`, manifest present with the records of the files written before it, and no `*.seance-tmp-*` file left.
- **E8 Generated JSON**: each hook file parses and matches a test-only zod schema (`version: "v1"`, `hooks` array of `{ name, trigger in the 10 tech.md triggers, matcher?, description?, action: { type: "command", command } | { type: "agent", prompt }, timeout? }`); the tutor agent parses, has no `model`, and its prompt contains the four tool names, the project name and `seance quiz`.

## Decision log (added Dec 1: decision log; req 11.x)

```ts
// core/decision-log.ts (pure; reused by sync, quiz, the hosted API and the Job 2 MCP tool get_decisions)
export const DECISIONS_PATH = "DECISIONS.md";
export const DECISION_LIMITS = { maxFileBytes: 262_144, maxEntries: 200, maxTitleChars: 200, maxFieldChars: 1_000, maxPromptChars: 4_096 } as const;
export const DECISION_FIELDS = ["built", "stuck", "options", "chose", "why", "openQuestions"] as const;
export type DecisionField = (typeof DECISION_FIELDS)[number];
export const DECISION_LABELS: Record<DecisionField, string>;   // "Built", "Stuck", "Options", "Chose", "Why", "Open questions"
export interface DecisionEntry {
  date: string;                    // "YYYY-MM-DD", shape only
  task: string;                    // "13", "3a", "13.2"
  title: string;                   // <= 200 chars
  fields: Partial<Record<DecisionField, string>>;   // each <= 1 000 chars, one line, trimmed, non-empty
  line: number;                    // 1-based line of the heading in the parsed text
}
export interface DecisionLog { entries: DecisionEntry[]; total: number }   // entries: the last 200 in file order; total: all headings
export function parseDecisionLog(text: string): DecisionLog;
export function latestDecision(log: DecisionLog): DecisionEntry | undefined;           // entries.at(-1)
export function hasChoice(entry: DecisionEntry): boolean;                                // chose and why both present
export function renderDecisionEntry(entry: Omit<DecisionEntry, "line">): string;       // heading + 6 bullets + "\n"
export function decisionPromptText(entry: DecisionEntry): string;                        // <= 4 096 chars
export function decisionKey(entry: DecisionEntry): string;                               // contentHash(`${date} Task ${task}: ${title}`)
export const DecisionLogStateSchema;   // z.object({ count: z.int().min(0).max(1_000_000), latestKey: z.string().regex(/^fnv1a32:[0-9a-f]{8}$/).nullable() })
export type DecisionLogState = { count: number; latestKey: string | null };
export function decisionLogState(log: DecisionLog): DecisionLogState;                   // { count: total, latestKey: latest ? decisionKey(latest) : null }
export function compareDecisionLog(stored: DecisionLogState | undefined, log: DecisionLog): "baseline" | "new-entry" | "no-new-entry";
// core/init-templates.ts
export const DECISIONS_TEMPLATE: string;
```

**Parsing** (`parseDecisionLog`), one pass over lines split at `\r\n`, `\n` or `\r`:
1. **Skipped regions.** A line whose trimmed text starts with `<!--` opens a comment that ends on the first line containing `-->` (same line included). A line starting with ```` ``` ```` or `~~~` (up to 3 leading spaces) opens a fence closed by the next line starting with the same marker. Skipped lines are never headings or fields; they end the current field.
2. **Heading.** `^## (\d{4}-\d{2}-\d{2}) Task ([A-Za-z0-9][A-Za-z0-9._-]{0,19}): (.*\S)\s*$`. It starts a new entry; title = group 3 trimmed, cut to 200. Any other line starting with `#` (any level) ends the current entry; following field lines are ignored until the next entry heading.
3. **Field.** `^[-*]\s+(?:\*\*)?(built|stuck|options|chose|why|open questions)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$` (case-insensitive) inside an entry. The first occurrence of a label wins; the value is trimmed.
4. **Continuation.** A non-blank line starting with 2+ spaces or a tab that is not a field line is appended to the current field with one space (nested option bullets keep their `- `). A blank line or any other line ends the current field.
5. **Clean and cap.** Every value: control characters and U+2028/U+2029 become a space, runs of whitespace collapse, trim, cut to 1 000 characters. An empty value is left out of `fields`. Keep `total`; keep only the last 200 entries.
No regular expression runs over the whole text, only per line, so the time is linear.

**Rendering** (`renderDecisionEntry`): `## {date} Task {task}: {title}` then `- {Label}: {value or "none"}` for the six labels in order, `\n` line breaks, final `\n`. Values and title go through the step-5 clean first, and `<!--` / `-->` are removed until none is left (so a rendered entry cannot open a comment). **`decisionPromptText`**: `toPlainText(renderDecisionEntry(entry), { keepNewlines: true, maxChars: 4_096 })`.

**Compare** (`compareDecisionLog`): `stored` undefined -> `baseline`; `log.total > stored.count` -> `new-entry`; latest exists and `decisionKey(latest) !== stored.latestKey` -> `new-entry`; else `no-new-entry`.

**`DECISIONS_TEMPLATE`** (unit `{ kind: "create-only", path: "DECISIONS.md", content }`, no `autoBody`; the `RenderedUnit` create-only member widens to `path: "PROJECT.md" | "DECISIONS.md"` with `autoBody` required only for `PROJECT.md`; `planInit`: missing -> `create`, `file` -> `unchanged`, `other` -> `skip-foreign`, no record):
```md
# DECISIONS.md

Decision log. After every task the AI agent adds one entry at the end of this file. Seance reads it: `seance sync` warns when a task added none, and `seance quiz` can ask about the latest one.

Format of an entry: a heading `## YYYY-MM-DD Task <id>: <title>`, then these six bullets in this order (write `none` when there is nothing to say): `- Built:` what was built and how; `- Stuck:` where it got stuck; `- Options:` the options considered; `- Chose:` what was chosen; `- Why:` why; `- Open questions:` questions for the user.

<!--
## YYYY-MM-DD Task <id>: <short title>
- Built: <what was built and how>
- Stuck: <where it got stuck, or none>
- Options: <option A; option B>
- Chose: <the option taken>
- Why: <the reason>
- Open questions: <questions for the user, or none>
-->
```
**Steering bullet** (req 11.1): appended after the "Read PROJECT.md first" bullet of `seance-project.md`; the AGENTS.md block body picks it up because it is built from the same bullets. The summary tip becomes "Commit `.kiro/`, `AGENTS.md`, `PROJECT.md`, `DECISIONS.md`, `.seance/config.json` and `.seance/manifest.json`. ...".

**Properties (fast-check, `numRuns` 100).** Generators: `arbDecisionEntry` = date from `fc.date` in 2000-2099 formatted, task from `[A-Za-z0-9._-]` (1-20, first alphanumeric), title and fields from `fc.string` plus a pool (`**`, `<!--`, `-->`, `` ` ``, `\n`, `\r`, `## `, `- Why:`, `\u2028`), each field present or absent, then run through the clean so the entry is in normal form; `arbLogText` = template, rendered entries, comments, fences, other headings and random lines joined in random order.
| # | Property | Req. |
|---|---|---|
| DL1 | `parseDecisionLog` never throws for `fc.string()` and `arbLogText`; deterministic; `entries.length <= min(total, 200)`; every title <= 200, every field 1-1 000 chars without a line break; every `line` is a heading line of the input. | 11.5, 11.6 |
| DL2 | Round trip: for 1-5 `arbDecisionEntry`, `parseDecisionLog(rendered.join("\n"))` gives `total` = k and the same entries in order (absent fields come back as `none`, so the generator compares through the render: `render(parse(render(e))) === render(e)`). With `DECISIONS_TEMPLATE` before them the entries are the same, `line` shifted. | 11.4, 11.8 |
| DL3 | `latestDecision` is the last entry; appending `"\n" + renderDecisionEntry(e)` to any `arbLogText` makes an entry equal to `e` the latest (when the text does not end inside an open comment or fence: the generator closes them). | 11.7 |
| DL4 | Text inside `<!-- -->` or a fence never gives an entry: wrapping any rendered entries in a comment gives `total` 0. `parseDecisionLog(DECISIONS_TEMPLATE).total === 0` (example). | 11.2, 11.5 |
| DL5 | `compareDecisionLog(decisionLogState(log), log) === "no-new-entry"` for every parsed `arbLogText`; `compareDecisionLog(undefined, log) === "baseline"`; appending a rendered entry gives `new-entry` against the state before. | sync 9.2 |
| DL6 | `decisionPromptText` is <= 4 096 chars, equals `toPlainText` of itself with `keepNewlines`, never contains `<!--`, deterministic. | 11.9 |
| DL7 | `planInit` never writes `DECISIONS.md` when it exists as any `file` text (`arbExisting` gains that path); the action is `unchanged`; missing -> `create` with exactly `DECISIONS_TEMPLATE`. P3 still holds with the new steering bullet. | 11.1, 11.3 |

Example tests: E-DL1 a hand-written entry with `- **Why:** x`, `- chose: y`, a nested `  - option A` under Options and a repeated `- Why:` parses to `why: "x"`, `chose: "y"`, `options: "... - option A"`; E-DL2 a `## Notes` heading between two entries ends the first; E-DL3 `## 2026-12-01 Task 13 Decision log` (no colon) is not an entry; E-DL4 205 entries give `total` 205 and 200 entries starting with the 6th.
