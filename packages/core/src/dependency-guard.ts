// The dependency guard: decides whether a shell command adds packages the user has not approved.
// `classifyShellCommand` is the typed version; `DEPENDENCY_GUARD_SCRIPT` is the same logic as a plain Node
// script that `seance init` writes into the project, so the hook runs without Seance installed. Pure: no file access.

export interface GuardVerdict {
  verdict: "allow" | "block";
  packages: string[]; // blocked entries (package names, or whole non-registry specs), first-seen order, no duplicates
}

// The message is built from two constants that the script shares, so the function and the script cannot drift apart.
const MESSAGE_START = "Seance dependency guard blocked this command because it adds: ";
const MESSAGE_END =
  ". Ask the user first: say what each package does, why it is needed, its weekly downloads and when its version was published (avoid versions from the last 7 days). If the user agrees, they run the command in their own terminal or add the names to dependencyGuard.allow in .seance/config.json. Do not try another way to install it.";

/** The text the guard writes to stderr when it blocks (the model reads it). */
export function guardMessage(packages: string[]): string {
  return MESSAGE_START + packages.join(", ") + MESSAGE_END;
}

/** Every start of `word` that is at least `from` characters long: `prefixes("link", 3)` is `lin`, `link`. */
function prefixes(word: string, from: number): string[] {
  const starts: string[] = [];
  for (let length = from; length <= word.length; length++) starts.push(word.slice(0, length));
  return starts;
}

// Sub-commands that add packages, per package manager. Anything else (run, ci, test, remove...) is not an install.
// npm accepts any unambiguous start of a command name, so the lists hold every name npm 11.0.0 resolves to the command
// (found with npm's own `deref`; requirements open question 49). `npm cit x` is blocked although `npm ci` ignores names.
// Edit both: this table is duplicated in DEPENDENCY_GUARD_SCRIPT.
const INSTALL_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  npm: [
    "install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "add",
    ...prefixes("link", 3), "ln",
    ...prefixes("install-test", 9), "it",
    ...prefixes("install-ci-test", 10), ...prefixes("clean-install-test", 14), "cit", "sit", "si",
  ],
  pnpm: ["add", "install", "i"],
  yarn: ["add"],
  bun: ["add", "a", "install", "i"],
};

// Flags whose next token is their value, not a package (`--omit dev`), per package manager.
// npm: checked in the npm 10.9.2 config definitions. pnpm: checked in `pnpm add/install --help` of pnpm 10.29.3
// (`-F` and `--registry` come from the earlier list). yarn and bun: only the names Vedant gave, not checked locally.
// `-w` and `--workspace` take a value only for npm; for pnpm `-w` means "workspace root" and takes none.
// A flag that is missing here makes the command block (its value is read as a package), never pass.
const VALUE_FLAGS: Readonly<Record<string, readonly string[]>> = {
  npm: [
    "-w", "--workspace", "--prefix", "-C", "--registry", "--tag", "--cache", "--omit", "--include", "--loglevel", "--install-strategy",
    "--before", "--otp", "--userconfig", "--save-prefix", "--fetch-retries", "--fetch-retry-mintimeout", "--fetch-retry-maxtimeout", "--fetch-timeout",
  ],
  pnpm: [
    "-C", "--dir", "--filter", "-F", "--filter-prod", "--reporter", "--loglevel", "--store-dir", "--virtual-store-dir", "--modules-dir",
    "--lockfile-dir", "--global-dir", "--hoist-pattern", "--public-hoist-pattern", "--network-concurrency", "--child-concurrency",
    "--changed-files-ignore-pattern", "--test-pattern", "--package-import-method", "--registry",
  ],
  yarn: ["--cwd"],
  bun: ["--cwd", "--backend", "--registry"],
};

// pnpm words that run the next sub-command in every workspace package: `pnpm m add x` is `pnpm add x` (open question 49).
const PNPM_RECURSIVE: readonly string[] = ["recursive", "multi", "m"];

// Words that can stand before the program of a command.
const KEYWORDS: readonly string[] = ["!", "if", "then", "elif", "else", "do", "while", "until"];
const WRAPPERS: readonly string[] = ["command", "time", "nohup", "exec", "builtin", "noglob"];
const SUDO_VALUE_FLAGS: readonly string[] = [
  "-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-r", "-t", "-U",
  "--user", "--group", "--host", "--prompt", "--close-from", "--chdir", "--chroot", "--command-timeout", "--role", "--type", "--other-user",
];
const ENV_VALUE_FLAGS: readonly string[] = ["-u", "-C", "-S", "--unset", "--chdir", "--split-string"];

// Programs that run the rest of the line as a command: the flags that take a value, and how many plain words come
// before that command (`timeout 60 npm i x`: one, the duration). nice, timeout and stdbuf: checked against GNU
// coreutils 8.32 (--help and a run each). ionice is not installed here; its list is from the util-linux man page.
// xargs is not here: the package names come from stdin, so there is nothing to read (open question 16).
interface Runner {
  valueFlags: readonly string[];
  words: number;
}
const RUNNERS: Readonly<Record<string, Runner>> = {
  sudo: { valueFlags: SUDO_VALUE_FLAGS, words: 0 },
  env: { valueFlags: ENV_VALUE_FLAGS, words: 0 },
  nice: { valueFlags: ["-n", "--adjustment"], words: 0 },
  timeout: { valueFlags: ["-k", "-s", "--kill-after", "--signal"], words: 1 },
  stdbuf: { valueFlags: ["-i", "-o", "-e", "--input", "--output", "--error"], words: 0 },
  ionice: { valueFlags: ["-c", "-n", "-p", "-P", "-u", "--class", "--classdata", "--pid", "--pgid", "--uid"], words: 0 },
};

// The two ways a command text can be read (open question 48). A command is blocked when either reading blocks.
type Shell = "posix" | "powershell";
const SHELLS: readonly Shell[] = ["posix", "powershell"];

// Characters that end a segment when they are outside quotes (`&`, `(` and the backtick are handled in splitSegments).
const SEGMENT_ENDS: readonly string[] = ["|", ";", "\n", "\r", ")", "{", "}"];
// Posix reading: a backslash outside quotes escapes only these (a backslash before other characters stays: C:\nodejs\npm.cmd).
const POSIX_ESCAPABLE = " \t'\"\\;|&(){}<>$`";
const POSIX_DOUBLE_QUOTE_ESCAPABLE = '"\\$`';

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const REDIRECTION = /^([0-9]*[<>]|&>)/; // `>log`, `2>`, `>>out`, `2>&1`, `&>log`
const REDIRECTION_OPERATOR_ONLY = /^(?:[0-9]*(?:>>?&?|<{1,3}&?)|&>>?)$/; // the target is the next token

const LOCAL_PATH = /^(\.{1,2}([\\/]|$)|\/|~[\\/]|[A-Za-z]:[\\/]|file:)/; // nothing is downloaded
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const REGISTRY_VERSION = /^[A-Za-z0-9.*^~<>=|+_ -]*$/;
const SCOPED_NAME = /^@[^/@]+\/[^/@]+$/;

/**
 * The length of the line break (`\n` = 1, `\r\n` = 2) that starts at `index`, or 0 when there is none.
 * PowerShell also counts a lone `\r` as a line break (1); the posix reading does not (open question 50).
 */
function lineBreakLength(command: string, index: number, posix: boolean): number {
  if (command.charAt(index) === "\n") return 1;
  if (command.startsWith("\r\n", index)) return 2;
  return !posix && command.charAt(index) === "\r" ? 1 : 0;
}

/** The index of the next `\n` or `\r` at or after `from`, or the length of the text when there is none (where a comment ends). */
function endOfLine(command: string, from: number): number {
  let end = from;
  while (end < command.length && command.charAt(end) !== "\n" && command.charAt(end) !== "\r") end++;
  return end;
}

/** True when `char` is one of the characters in `set` (an empty `char`, the end of the text, is never in it). */
function isOneOf(set: string, char: string): boolean {
  return char !== "" && set.includes(char);
}

/**
 * Cuts a command into segments of tokens, reading it the way `shell` would (open question 48).
 * Outside quotes `&&`, `||`, `;`, `|`, `&`, line breaks, `(`, `)`, `{`, `}` end a segment (so `$(npm i x)` is checked), and so
 * does the backtick in the posix reading; an `&` that is part of a redirection (`2>&1`, `&>log`) does not.
 * Whitespace outside quotes ends a token; quote characters are dropped. Escapes and line continuations (design, step 1):
 *   posix:      `\<LF>` joins the word; `\"`, `\'`, `\;`, `\ ` and so on are plain characters; a lone backtick ends the segment.
 *   powershell: backtick + `<LF>` separates two words but keeps the segment; backtick + any character is that character;
 *               a `\` before a line break is dropped and the line break ends the segment; other `\` are ordinary;
 *               a lone `\r` is a line break too.
 * Comments (open question 50, both readings): a `#` at the start of a word runs to the next `\n` or `\r`, which still ends
 * the segment; a `#` inside a word is ordinary. PowerShell only: `<#` at the start of a word runs through the next `#>`.
 * Posix only: `$'...'` is an ANSI-C string where `\'` and `\\` are escapes and the other escapes are kept as written.
 *
 * Edit both: this logic is duplicated in DEPENDENCY_GUARD_SCRIPT, P10 checks they agree.
 */
function splitSegments(command: string, shell: Shell): string[][] {
  const posix = shell === "posix";
  const segments: string[][] = [];
  let tokens: string[] = [];
  let token = "";
  let quote = ""; // "", "'", '"' or (posix only) "$'"
  let quotedWord = false; // a quote opened in the current word, so a `#` after it (`''#x`) is not the start of a word
  const endToken = (): void => {
    if (token !== "") tokens.push(token);
    token = "";
    quotedWord = false;
  };
  const endSegment = (): void => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < command.length; i++) {
    const char = command.charAt(i);
    const next = command.charAt(i + 1);
    const lineBreak = lineBreakLength(command, i + 1, posix); // a line break right after this character
    const wordStart = token === "" && !quotedWord;
    if (quote === "'") {
      if (char === "'") quote = "";
      else token += char;
    } else if (quote === "$'") {
      if (char === "'") quote = "";
      else if (char === "\\" && (next === "'" || next === "\\")) token += command.charAt(++i); // the two escapes that decide where the string ends
      else token += char;
    } else if (quote === '"') {
      if (char === '"') quote = "";
      else if (char === (posix ? "\\" : "`") && lineBreak > 0) i += lineBreak; // continuation inside quotes: dropped
      else if (posix && char === "\\" && isOneOf(POSIX_DOUBLE_QUOTE_ESCAPABLE, next)) token += command.charAt(++i);
      else if (!posix && char === "`" && next !== "") token += command.charAt(++i);
      else token += char;
    } else if (char === "#" && wordStart) {
      i = endOfLine(command, i) - 1; // a comment: the line break is read next and ends the segment
    } else if (!posix && char === "<" && next === "#" && wordStart) {
      const close = command.indexOf("#>", i + 2); // a PowerShell block comment, also over several lines
      i = close === -1 ? command.length : close + 1;
    } else if (posix && char === "$" && next === "'") {
      quote = "$'"; // an ANSI-C string; the `$` is not part of the word
      quotedWord = true;
      i++;
    } else if (char === "'" || char === '"') {
      quote = char;
      quotedWord = true;
    } else if (posix && char === "\\" && lineBreak > 0) {
      i += lineBreak; // `np\<LF>m` is `npm`: the word goes on
    } else if (!posix && char === "`" && lineBreak > 0) {
      endToken(); // line continuation: two words, the segment goes on
      i += lineBreak;
    } else if (!posix && char === "\\" && lineBreak > 0) {
      // A bash-style continuation read by PowerShell: drop the backslash, the line break ends the segment next.
    } else if (posix && char === "\\" && isOneOf(POSIX_ESCAPABLE, next)) {
      token += command.charAt(++i); // the escaped character is part of the word and does nothing else
    } else if (char === "`") {
      if (posix) endSegment(); // command substitution
      else if (next !== "") token += command.charAt(++i); // PowerShell escape; a trailing backtick is dropped
    } else if (char === "&") {
      // `&` ends a segment, except inside a redirection: `2>&1` and `>&2` (before is > or <), `&>log` and `&>>log` (after is >).
      const before = command.charAt(i - 1);
      if (before === ">" || before === "<" || next === ">") token += char;
      else endSegment();
    } else if (char === "(") {
      if (token.endsWith("$")) token = token.slice(0, -1); // `$(`
      endSegment();
    } else if (SEGMENT_ENDS.includes(char)) {
      endSegment();
    } else if (/\s/.test(char)) {
      endToken();
    } else {
      token += char;
    }
  }
  endSegment();
  return segments;
}

/** The program name of a token: last path part, lower case, without `.cmd`, `.exe` or `.ps1` (`C:\nodejs\NPM.cmd` -> `npm`). */
function programName(token: string): string {
  const parts = token.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").toLowerCase().replace(/\.(cmd|exe|ps1)$/, "");
}

/**
 * True when this flag is followed by its value as a separate token. A short cluster like `-Eu` is read like getopt:
 * with `-u` a value flag, `-Eu bob` takes `bob` (the value flag is the last letter), `-uroot` does not (`root` is the
 * rest of the same token), and `--user bob` takes `bob` while `--user=bob` is one token and does not.
 */
function takesNextToken(flag: string, valueFlags: readonly string[]): boolean {
  if (flag.startsWith("--")) return valueFlags.includes(flag);
  for (let k = 1; k < flag.length; k++) {
    if (valueFlags.includes(`-${flag.charAt(k)}`)) return k === flag.length - 1; // else the value is the rest of the token
  }
  return false;
}

/** The index after the flags that start at `from`; a flag in `valueFlags` also skips its value. */
function skipFlags(tokens: string[], from: number, valueFlags: readonly string[]): number {
  let i = from;
  while (i < tokens.length) {
    const token = tokens[i] ?? "";
    if (!token.startsWith("-") || token === "-") break;
    i += takesNextToken(token, valueFlags) ? 2 : 1;
  }
  return i;
}

/** The index of the program in a segment: skips assignments, `!`, shell keywords, wrappers and the runners of RUNNERS with their flags. */
function programIndex(tokens: string[]): number {
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i] ?? "";
    const name = programName(token);
    // hasOwn: a program called "constructor" must not find something on Object.prototype.
    const runner = Object.hasOwn(RUNNERS, name) ? RUNNERS[name] : undefined;
    if (ENV_ASSIGNMENT.test(token) || KEYWORDS.includes(token)) i += 1;
    else if (WRAPPERS.includes(name)) i = skipFlags(tokens, i + 1, []);
    else if (runner !== undefined) i = skipFlags(tokens, i + 1, runner.valueFlags) + runner.words;
    else break;
  }
  return i;
}

interface Entry {
  label: string; // the package name, or the whole spec when it is not a registry spec
  always: boolean; // true: blocked even when the name is on the allow list
}

/** Local path: undefined (nothing downloaded). Registry spec: its name. Anything else: the whole spec, always blocked. */
function classifySpec(spec: string): Entry | undefined {
  if (LOCAL_PATH.test(spec)) return undefined;
  const remote: Entry = { label: spec, always: true };
  if (URL_SCHEME.test(spec)) return remote;
  const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  const name = at === -1 ? spec : spec.slice(0, at);
  const version = at === -1 ? "" : spec.slice(at + 1);
  if (version.startsWith("file:")) return undefined;
  if (!REGISTRY_VERSION.test(version)) return remote;
  const nameOk = name.startsWith("@") ? SCOPED_NAME.test(name) : !name.includes("/");
  return nameOk ? { label: name, always: false } : remote;
}

/** The packages one segment installs; empty for anything that is not a package-adding command. */
function installedEntries(tokens: string[]): Entry[] {
  const start = programIndex(tokens);
  const first = tokens[start];
  if (first === undefined) return [];
  const program = programName(first);
  // hasOwn: a program called "constructor" or "__proto__" must not find something on Object.prototype.
  if (!Object.hasOwn(INSTALL_COMMANDS, program)) return [];
  const verbs = INSTALL_COMMANDS[program] ?? [];
  const valueFlags = VALUE_FLAGS[program] ?? [];

  const positional: string[] = [];
  for (let i = start + 1; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (REDIRECTION.test(token)) {
      if (REDIRECTION_OPERATOR_ONLY.test(token)) i += 1; // skip the file name too
    } else if (token.startsWith("-")) {
      if (valueFlags.includes(token)) i += 1;
    } else {
      positional.push(token);
    }
  }
  let at = 0;
  if (program === "yarn") {
    while (positional[at] === "global") at += 1;
    if (positional[at] === "workspace") at += 2; // `yarn workspace <name> add x`
  }
  if (program === "pnpm") {
    while (PNPM_RECURSIVE.includes(positional[at] ?? "")) at += 1; // `pnpm recursive add x`, `pnpm m add x`
  }
  const subcommand = positional[at];
  let specsFrom = at + 1;
  if (program === "yarn" && subcommand === "workspaces" && positional[at + 1] === "foreach") {
    // `yarn workspaces foreach -A add x`: the first `add` after `foreach` is the sub-command. A flag value before it
    // (`--include web`) is just another word, so it cannot hide the `add`.
    const addAt = positional.indexOf("add", at + 2);
    if (addAt === -1) return [];
    specsFrom = addAt + 1;
  } else if (subcommand === undefined || !verbs.includes(subcommand)) {
    return [];
  }
  const entries: Entry[] = [];
  for (const spec of positional.slice(specsFrom)) {
    const entry = classifySpec(spec);
    if (entry !== undefined) entries.push(entry);
  }
  return entries;
}

/**
 * Decides whether a shell command may run. The command is read as a POSIX shell and as PowerShell would read it, and
 * blocked when either reading blocks (open question 48). It blocks when any segment adds a registry package whose name is not in
 * `allow`, or any package that is not a registry spec (a URL, `owner/repo`, `zod@npm:evil`), which `allow` cannot approve.
 * Installs from the lockfile or from a local path (no package named) and every other command are allowed. Never throws.
 */
export function classifyShellCommand(command: string, allow: readonly string[]): GuardVerdict {
  const blocked: string[] = [];
  for (const shell of SHELLS) {
    for (const segment of splitSegments(command, shell)) {
      for (const entry of installedEntries(segment)) {
        if ((entry.always || !allow.includes(entry.label)) && !blocked.includes(entry.label)) blocked.push(entry.label);
      }
    }
  }
  return blocked.length === 0 ? { verdict: "allow", packages: [] } : { verdict: "block", packages: blocked };
}

/**
 * The guard as a plain Node ESM script (only `node:` imports), written to `.kiro/seance/dependency-guard.mjs`.
 * Same rules as `classifyShellCommand`; the differential test (P10) runs the real script against the function.
 * Written with String.raw so backslashes reach the file untouched. Keep backticks and dollar-brace out of it:
 * the backtick is written as the escape x60 inside a string, and the script never has a dollar sign before a brace.
 */
export const DEPENDENCY_GUARD_SCRIPT: string = String.raw`// Seance dependency guard, written by "seance init".
// Kiro runs this before every shell command (hook: .kiro/hooks/seance-dependency-guard.json).
// It blocks commands that add packages not listed in dependencyGuard.allow of .seance/config.json.
// Safe to delete together with that hook file. It never exits with code 1: on any problem the command runs.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_STDIN_BYTES = 100 * 1024;
const MAX_CONFIG_BYTES = 256 * 1024;
// Every start of word that is at least from characters long: prefixes("link", 3) is lin, link.
function prefixes(word, from) {
  const starts = [];
  for (let length = from; length <= word.length; length++) starts.push(word.slice(0, length));
  return starts;
}
// Edit both: this table is duplicated from INSTALL_COMMANDS in @seance/core (dependency-guard.ts); P10 checks they agree.
const INSTALL_COMMANDS = {
  npm: [
    "install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "add",
    ...prefixes("link", 3), "ln",
    ...prefixes("install-test", 9), "it",
    ...prefixes("install-ci-test", 10), ...prefixes("clean-install-test", 14), "cit", "sit", "si",
  ],
  pnpm: ["add", "install", "i"],
  yarn: ["add"],
  bun: ["add", "a", "install", "i"],
};
const VALUE_FLAGS = {
  npm: [
    "-w", "--workspace", "--prefix", "-C", "--registry", "--tag", "--cache", "--omit", "--include", "--loglevel", "--install-strategy",
    "--before", "--otp", "--userconfig", "--save-prefix", "--fetch-retries", "--fetch-retry-mintimeout", "--fetch-retry-maxtimeout", "--fetch-timeout",
  ],
  pnpm: [
    "-C", "--dir", "--filter", "-F", "--filter-prod", "--reporter", "--loglevel", "--store-dir", "--virtual-store-dir", "--modules-dir",
    "--lockfile-dir", "--global-dir", "--hoist-pattern", "--public-hoist-pattern", "--network-concurrency", "--child-concurrency",
    "--changed-files-ignore-pattern", "--test-pattern", "--package-import-method", "--registry",
  ],
  yarn: ["--cwd"],
  bun: ["--cwd", "--backend", "--registry"],
};
const PNPM_RECURSIVE = ["recursive", "multi", "m"];
const KEYWORDS = ["!", "if", "then", "elif", "else", "do", "while", "until"];
const WRAPPERS = ["command", "time", "nohup", "exec", "builtin", "noglob"];
const SUDO_VALUE_FLAGS = [
  "-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-r", "-t", "-U",
  "--user", "--group", "--host", "--prompt", "--close-from", "--chdir", "--chroot", "--command-timeout", "--role", "--type", "--other-user",
];
const ENV_VALUE_FLAGS = ["-u", "-C", "-S", "--unset", "--chdir", "--split-string"];
const RUNNERS = {
  sudo: { valueFlags: SUDO_VALUE_FLAGS, words: 0 },
  env: { valueFlags: ENV_VALUE_FLAGS, words: 0 },
  nice: { valueFlags: ["-n", "--adjustment"], words: 0 },
  timeout: { valueFlags: ["-k", "-s", "--kill-after", "--signal"], words: 1 },
  stdbuf: { valueFlags: ["-i", "-o", "-e", "--input", "--output", "--error"], words: 0 },
  ionice: { valueFlags: ["-c", "-n", "-p", "-P", "-u", "--class", "--classdata", "--pid", "--pgid", "--uid"], words: 0 },
};
const SHELLS = ["posix", "powershell"];
const SEGMENT_ENDS = ["|", ";", "\n", "\r", ")", "{", "}"];
const POSIX_ESCAPABLE = " \t'\"\\;|&(){}<>$\x60";
const POSIX_DOUBLE_QUOTE_ESCAPABLE = '"\\$\x60';
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const REDIRECTION = /^([0-9]*[<>]|&>)/;
const REDIRECTION_OPERATOR_ONLY = /^(?:[0-9]*(?:>>?&?|<{1,3}&?)|&>>?)$/;
const LOCAL_PATH = /^(\.{1,2}([\\/]|$)|\/|~[\\/]|[A-Za-z]:[\\/]|file:)/;
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const REGISTRY_VERSION = /^[A-Za-z0-9.*^~<>=|+_ -]*$/;
const SCOPED_NAME = /^@[^/@]+\/[^/@]+$/;
const MESSAGE_START = ${JSON.stringify(MESSAGE_START)};
const MESSAGE_END = ${JSON.stringify(MESSAGE_END)};

// Reads stdin until it ends. Gives null when it is too big or takes longer than 3 seconds.
function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      process.stdin.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 3000);
    process.stdin.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_STDIN_BYTES) finish(null);
      else chunks.push(chunk);
    });
    process.stdin.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", () => finish(null));
  });
}

// The allow list from .seance/config.json in the folder the hook runs in (the project root). Empty when anything is off.
function readAllow() {
  try {
    const file = join(process.cwd(), ".seance", "config.json");
    if (statSync(file).size > MAX_CONFIG_BYTES) return [];
    const allow = JSON.parse(readFileSync(file, "utf8")).dependencyGuard.allow;
    return Array.isArray(allow) && allow.every((name) => typeof name === "string") ? allow : [];
  } catch {
    return [];
  }
}

// The length of the line break (LF = 1, CR LF = 2) that starts at index, or 0 when there is none.
// PowerShell also counts a lone CR as a line break (1); the posix reading does not.
function lineBreakLength(command, index, posix) {
  if (command.charAt(index) === "\n") return 1;
  if (command.startsWith("\r\n", index)) return 2;
  return !posix && command.charAt(index) === "\r" ? 1 : 0;
}

// The index of the next LF or CR at or after from, or the length of the text when there is none (where a comment ends).
function endOfLine(command, from) {
  let end = from;
  while (end < command.length && command.charAt(end) !== "\n" && command.charAt(end) !== "\r") end++;
  return end;
}

// True when char is one of the characters in set (an empty char, the end of the text, never is).
function isOneOf(set, char) {
  return char !== "" && set.includes(char);
}

// Edit both: this logic is duplicated from splitSegments in @seance/core (dependency-guard.ts); P10 checks they agree.
// Reads the command the way a POSIX shell or the way PowerShell would; the command is blocked when either reading blocks.
// A hash at the start of a word is a comment up to the next LF or CR (which still ends the segment); PowerShell also has
// block comments that start with less-than and hash; the posix reading has ANSI-C strings (dollar plus single quote).
function splitSegments(command, shell) {
  const posix = shell === "posix";
  const segments = [];
  let tokens = [];
  let token = "";
  let quote = ""; // "", a single quote, a double quote or (posix only) dollar plus single quote
  let quotedWord = false; // a quote opened in the current word, so a hash after it is not the start of a word
  const endToken = () => {
    if (token !== "") tokens.push(token);
    token = "";
    quotedWord = false;
  };
  const endSegment = () => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < command.length; i++) {
    const char = command.charAt(i);
    const next = command.charAt(i + 1);
    const lineBreak = lineBreakLength(command, i + 1, posix);
    const wordStart = token === "" && !quotedWord;
    if (quote === "'") {
      if (char === "'") quote = "";
      else token += char;
    } else if (quote === "$'") {
      if (char === "'") quote = "";
      else if (char === "\\" && (next === "'" || next === "\\")) token += command.charAt(++i);
      else token += char;
    } else if (quote === '"') {
      if (char === '"') quote = "";
      else if (char === (posix ? "\\" : "\x60") && lineBreak > 0) i += lineBreak;
      else if (posix && char === "\\" && isOneOf(POSIX_DOUBLE_QUOTE_ESCAPABLE, next)) token += command.charAt(++i);
      else if (!posix && char === "\x60" && next !== "") token += command.charAt(++i);
      else token += char;
    } else if (char === "#" && wordStart) {
      i = endOfLine(command, i) - 1;
    } else if (!posix && char === "<" && next === "#" && wordStart) {
      const close = command.indexOf("#>", i + 2);
      i = close === -1 ? command.length : close + 1;
    } else if (posix && char === "$" && next === "'") {
      quote = "$'";
      quotedWord = true;
      i++;
    } else if (char === "'" || char === '"') {
      quote = char;
      quotedWord = true;
    } else if (posix && char === "\\" && lineBreak > 0) {
      i += lineBreak;
    } else if (!posix && char === "\x60" && lineBreak > 0) {
      endToken();
      i += lineBreak;
    } else if (!posix && char === "\\" && lineBreak > 0) {
      // A bash-style continuation read by PowerShell: drop the backslash, the line break ends the segment next.
    } else if (posix && char === "\\" && isOneOf(POSIX_ESCAPABLE, next)) {
      token += command.charAt(++i);
    } else if (char === "\x60") {
      if (posix) endSegment();
      else if (next !== "") token += command.charAt(++i);
    } else if (char === "&") {
      // An ampersand ends a segment, except inside a redirection: 2>&1 and >&2 (before is > or <), &>log (after is >).
      const before = command.charAt(i - 1);
      if (before === ">" || before === "<" || next === ">") token += char;
      else endSegment();
    } else if (char === "(") {
      if (token.endsWith("$")) token = token.slice(0, -1);
      endSegment();
    } else if (SEGMENT_ENDS.includes(char)) {
      endSegment();
    } else if (/\s/.test(char)) {
      endToken();
    } else {
      token += char;
    }
  }
  endSegment();
  return segments;
}

function programName(token) {
  const parts = token.split(/[\\/]/);
  return (parts[parts.length - 1] || "").toLowerCase().replace(/\.(cmd|exe|ps1)$/, "");
}

// With -u a value flag: "-Eu bob" takes bob (the value flag is the last letter), "-uroot" does not (root is the rest
// of the same token), "--user bob" takes bob and "--user=bob" is one token.
function takesNextToken(flag, valueFlags) {
  if (flag.startsWith("--")) return valueFlags.includes(flag);
  for (let k = 1; k < flag.length; k++) {
    if (valueFlags.includes("-" + flag.charAt(k))) return k === flag.length - 1;
  }
  return false;
}

function skipFlags(tokens, from, valueFlags) {
  let i = from;
  while (i < tokens.length) {
    const token = tokens[i];
    if (!token.startsWith("-") || token === "-") break;
    i += takesNextToken(token, valueFlags) ? 2 : 1;
  }
  return i;
}

function programIndex(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    const name = programName(token);
    const runner = Object.hasOwn(RUNNERS, name) ? RUNNERS[name] : undefined;
    if (ENV_ASSIGNMENT.test(token) || KEYWORDS.includes(token)) i += 1;
    else if (WRAPPERS.includes(name)) i = skipFlags(tokens, i + 1, []);
    else if (runner !== undefined) i = skipFlags(tokens, i + 1, runner.valueFlags) + runner.words;
    else break;
  }
  return i;
}

// A local path gives undefined; a registry spec gives its name; anything else gives the whole spec, always blocked.
function classifySpec(spec) {
  if (LOCAL_PATH.test(spec)) return undefined;
  const remote = { label: spec, always: true };
  if (URL_SCHEME.test(spec)) return remote;
  const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  const name = at === -1 ? spec : spec.slice(0, at);
  const version = at === -1 ? "" : spec.slice(at + 1);
  if (version.startsWith("file:")) return undefined;
  if (!REGISTRY_VERSION.test(version)) return remote;
  const nameOk = name.startsWith("@") ? SCOPED_NAME.test(name) : !name.includes("/");
  return nameOk ? { label: name, always: false } : remote;
}

function installedEntries(tokens) {
  const start = programIndex(tokens);
  if (start >= tokens.length) return [];
  const program = programName(tokens[start]);
  if (!Object.hasOwn(INSTALL_COMMANDS, program)) return [];
  const verbs = INSTALL_COMMANDS[program];
  const valueFlags = VALUE_FLAGS[program];

  const positional = [];
  for (let i = start + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (REDIRECTION.test(token)) {
      if (REDIRECTION_OPERATOR_ONLY.test(token)) i += 1;
    } else if (token.startsWith("-")) {
      if (valueFlags.includes(token)) i += 1;
    } else {
      positional.push(token);
    }
  }
  let at = 0;
  if (program === "yarn") {
    while (positional[at] === "global") at += 1;
    if (positional[at] === "workspace") at += 2;
  }
  if (program === "pnpm") {
    while (PNPM_RECURSIVE.includes(positional[at] || "")) at += 1;
  }
  const subcommand = positional[at];
  let specsFrom = at + 1;
  if (program === "yarn" && subcommand === "workspaces" && positional[at + 1] === "foreach") {
    const addAt = positional.indexOf("add", at + 2);
    if (addAt === -1) return [];
    specsFrom = addAt + 1;
  } else if (subcommand === undefined || !verbs.includes(subcommand)) {
    return [];
  }
  const entries = [];
  for (const spec of positional.slice(specsFrom)) {
    const entry = classifySpec(spec);
    if (entry !== undefined) entries.push(entry);
  }
  return entries;
}

function blockedNames(command, allow) {
  const blocked = [];
  for (const shell of SHELLS) {
    for (const segment of splitSegments(command, shell)) {
      for (const entry of installedEntries(segment)) {
        if ((entry.always || !allow.includes(entry.label)) && !blocked.includes(entry.label)) blocked.push(entry.label);
      }
    }
  }
  return blocked;
}

// The command string of a hook event (current and older payload spelling), or undefined.
function commandOf(event) {
  if (typeof event !== "object" || event === null) return undefined;
  for (const key of ["tool_input", "toolArgs"]) {
    const input = event[key];
    if (typeof input === "object" && input !== null && typeof input.command === "string") return input.command;
  }
  return undefined;
}

async function main() {
  const text = await readStdin();
  if (text === null) return 0;
  let command;
  try {
    command = commandOf(JSON.parse(text));
  } catch {
    return 0;
  }
  if (command === undefined) return 0;
  const blocked = blockedNames(command, readAllow());
  if (blocked.length === 0) return 0;
  process.stderr.write(MESSAGE_START + blocked.join(", ") + MESSAGE_END);
  return 2;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.exitCode = 0;
  },
);
`;
