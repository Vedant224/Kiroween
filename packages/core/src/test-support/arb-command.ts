// fast-check generator for shell commands made of 1-3 segments, with the packages the commands install.
// Test-only helper for the dependency guard tests (P9 and P10). It does not use the guard's own tables.
import fc from "fast-check";

/** One thing a command installs: a registry name, or (always: true) a spec that no allow list can approve. */
export interface Install {
  label: string;
  always: boolean;
}

export interface GeneratedCommand {
  command: string;
  installs: Install[]; // first-seen order, no duplicate labels (before the allow list is applied)
  ordered: boolean; // false when a PowerShell (backtick) line continuation was used: the guard then finds the same names, but maybe in another order
}

type Manager = "npm" | "pnpm" | "yarn" | "bun" | "other";

// Each way to write a program, with the package manager it means.
const PROGRAMS: readonly { text: string; manager: Manager; bashOnly?: boolean }[] = [
  { text: "npm", manager: "npm" },
  { text: "NPM.cmd", manager: "npm" },
  { text: "C:\\nodejs\\npm.cmd", manager: "npm" },
  { text: "/usr/local/bin/npm", manager: "npm" },
  { text: '"npm"', manager: "npm" },
  // A bash ANSI-C string. Only in bash-style commands: PowerShell reads it as `$npm`, so only the posix reading finds the
  // install, and a PowerShell backtick continuation would make the posix reading lose it (the command is not valid bash then).
  { text: "$'npm'", manager: "npm", bashOnly: true },
  { text: "pnpm", manager: "pnpm" },
  { text: "'pnpm'", manager: "pnpm" },
  { text: "Yarn", manager: "yarn" },
  { text: "yarn.exe", manager: "yarn" },
  { text: "bun", manager: "bun" },
  { text: "git", manager: "other" },
  { text: "node", manager: "other" },
];

// `yarn global add`, `yarn workspace web add`, `pnpm m add`, `npm link`, `npm it` and `npm cit` are install forms too.
const INSTALL_VERBS: Record<Manager, string[]> = {
  npm: ["install", "i", "add", "link", "ln", "lin", "install-test", "install-t", "it", "install-ci-test", "cit", "sit"],
  pnpm: ["add", "install", "i", "recursive add", "multi add", "m add", "-r add", "recursive install"],
  yarn: ["add", "global add", "workspace web add", "workspaces foreach -A add", "workspaces foreach --include web -pt add"],
  bun: ["add", "install", "i"],
  other: [],
};
const OTHER_VERBS = ["run", "test", "ci", "remove", "update", "commit", "status", "build", "global remove", "workspace web remove", "workspaces foreach -A run", "recursive run"];

// Words that can stand before the program, in any order and number.
const PREFIX_WORDS = [
  "CI=1", "FOO=bar", "sudo", "sudo -E", "sudo -u bob", "sudo -Eu bob", "sudo --", "/usr/bin/sudo", "env", "env -i", "env -u NAME",
  "command", "time", "nohup", "exec", "builtin", "noglob", "!",
  "nice", "nice -n 5", "nice -5", "nice --adjustment=5", "timeout 60", "timeout -k 5 60", "stdbuf -oL", "stdbuf -o L -e 0", "ionice -c 3", "ionice -c3 -n 7",
];

interface SpecChoice {
  spec: string;
  install?: Install; // undefined: a local path, nothing is installed from the registry
}
const registry = (spec: string, name: string): SpecChoice => ({ spec, install: { label: name, always: false } });
const remote = (spec: string): SpecChoice => ({ spec, install: { label: spec, always: true } });
const SPECS: readonly SpecChoice[] = [
  registry("zod", "zod"),
  registry("@scope/pkg@1.2.3", "@scope/pkg"),
  registry("@scope/pkg", "@scope/pkg"),
  registry("react@19", "react"),
  registry("left-pad", "left-pad"),
  registry("zod#x", "zod#x"), // a `#` inside a word is not a comment
  remote("zod@npm:evil"),
  remote("zod@github:evil/repo"),
  remote("github:x/y"),
  remote("x/y"),
  remote("https://example.com/x.tgz"),
  remote("git+https://example.com/x.git"),
  { spec: "./x" },
  { spec: "../x" },
  { spec: "/abs/x" },
  { spec: "C:\\x" },
  { spec: "file:../x" },
  { spec: "~/x" },
  { spec: "~\\x" },
];

/** Package names the generated commands can install from the registry; use them to build allow lists. */
export const POOL_NAMES: readonly string[] = ["zod", "@scope/pkg", "react", "left-pad", "zod#x"];

const FLAGS = ["--save-exact", "-D", "--silent", "--save-dev", "-E"];
// Flags that take a value, per manager (the same names the guard documents; yarn and bun are the names Vedant gave).
const VALUE_FLAGS: Record<Manager, string[]> = {
  npm: ["--registry", "--tag", "--prefix", "-C", "-w", "--workspace", "--omit", "--include", "--loglevel", "--install-strategy", "--cache", "--before", "--otp", "--userconfig", "--save-prefix", "--fetch-retries", "--fetch-retry-mintimeout", "--fetch-retry-maxtimeout", "--fetch-timeout"],
  pnpm: ["--filter", "-F", "--dir", "-C", "--reporter", "--loglevel", "--registry", "--store-dir"],
  yarn: ["--cwd"],
  bun: ["--cwd", "--backend", "--registry"],
  other: ["--registry", "--cwd"],
};
const FLAG_VALUES = ["web", "packages/cli", "x", "dev", "hoisted"];
const REDIRECTIONS = ["2>&1", ">out.log", "> out.log", ">> out.log", "2>/dev/null", "2> err.log", "&>log", ">&2", "< in.txt"];
const SEPARATORS = ["&&", "||", ";", "|", "&", "\n"];
const QUOTES = ["", "", "", '"', "'"];

const arbItem = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant("spec" as const), choice: fc.constantFrom(...SPECS), quote: fc.constantFrom(...QUOTES) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("flag" as const), flag: fc.constantFrom(...FLAGS) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("valueFlag" as const), pick: fc.nat(), value: fc.constantFrom(...FLAG_VALUES), equals: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("redirect" as const), text: fc.constantFrom(...REDIRECTIONS) }) },
);

/** The text of a flag with its value: `--omit dev`, or `--omit=dev` when the flag is long and `equals` is set. */
function valueFlagWords(flag: string, value: string, equals: boolean): string[] {
  return equals && flag.startsWith("--") ? [`${flag}=${value}`] : [flag, value];
}

// What comes between two words of a continued command: the continuation itself and an indent. The text before it ends with a space.
const CONTINUATIONS: Record<"bash" | "bashCrlf" | "powershell" | "powershellCrlf", string> = {
  bash: "\\\n  ",
  bashCrlf: "\\\r\n  ",
  powershell: "`\n  ",
  powershellCrlf: "`\r\n  ",
};

// A command is written for one shell. bash style may use a backtick substitution and `\`-continuations; powershell style
// may use backtick continuations (and no backtick substitution). Mixing them is not a command anyone writes, and the two
// readings of the guard then disagree on the garbled rest (open question 48), so each generated command picks one style.
type Style = "bash" | "powershell";

function arbSegment(style: Style): fc.Arbitrary<{ text: string; installs: Install[]; ordered: boolean }> {
  return fc
  .record({
    prefixes: fc.array(fc.constantFrom(...PREFIX_WORDS), { maxLength: 2 }),
    program: fc.constantFrom(...PROGRAMS.filter((candidate) => style === "bash" || candidate.bashOnly !== true)),
    flagsBefore: fc.array(fc.constantFrom(...FLAGS), { maxLength: 1 }),
    valueFlagBefore: fc.option(fc.record({ pick: fc.nat(), value: fc.constantFrom(...FLAG_VALUES), equals: fc.boolean() }), { nil: undefined }),
    redirectBefore: fc.option(fc.constantFrom(...REDIRECTIONS), { nil: undefined }),
    verbPick: fc.nat(),
    useOtherVerb: fc.constantFrom(false, false, true),
    items: fc.array(arbItem, { maxLength: 5 }),
    wrap: fc.constantFrom("none", "none", "none", "paren", "brace", "subst", "if", ...(style === "bash" ? (["backtick"] as const) : [])),
    // A line continuation at one word break (after a space, never glued to a word); undefined = none.
    continuation: fc.option(
      fc.record({ at: fc.nat(), kind: fc.constantFrom(...(style === "bash" ? (["bash", "bashCrlf"] as const) : (["powershell", "powershellCrlf"] as const))) }),
      { nil: undefined },
    ),
  })
  .map(({ prefixes, program, flagsBefore, valueFlagBefore, redirectBefore, verbPick, useOtherVerb, items, wrap, continuation }) => {
    const installVerbs = INSTALL_VERBS[program.manager];
    const verbs = useOtherVerb || installVerbs.length === 0 ? OTHER_VERBS : installVerbs;
    const verb = verbs[verbPick % verbs.length] ?? "run";
    const isInstall = installVerbs.includes(verb);
    const valueFlags = VALUE_FLAGS[program.manager];
    const words = [...prefixes, program.text, ...flagsBefore];
    if (valueFlagBefore !== undefined) {
      const flag = valueFlags[valueFlagBefore.pick % valueFlags.length] ?? "--registry";
      words.push(...valueFlagWords(flag, valueFlagBefore.value, valueFlagBefore.equals));
    }
    if (redirectBefore !== undefined) words.push(redirectBefore);
    words.push(verb);
    const installs: Install[] = [];
    for (const item of items) {
      if (item.kind === "spec") {
        words.push(`${item.quote}${item.choice.spec}${item.quote}`);
        if (isInstall && item.choice.install !== undefined) installs.push(item.choice.install);
      } else if (item.kind === "flag") {
        words.push(item.flag);
      } else if (item.kind === "valueFlag") {
        const flag = valueFlags[item.pick % valueFlags.length] ?? "--registry";
        words.push(...valueFlagWords(flag, item.value, item.equals));
      } else {
        words.push(item.text);
      }
    }
    // No continuation inside a backtick wrapper: bash ends the substitution at an inner backtick.
    const usable = wrap === "backtick" ? undefined : continuation;
    let text = words.join(" ");
    if (usable !== undefined) {
      const cut = usable.at % (words.length - 1); // words.length is at least 2 (program and verb)
      text = `${words.slice(0, cut + 1).join(" ")} ${CONTINUATIONS[usable.kind]}${words.slice(cut + 1).join(" ")}`;
    }
    const wrapped =
      wrap === "paren" ? `(${text})`
      : wrap === "brace" ? `{ ${text}; }`
      : wrap === "subst" ? `echo $(${text})`
      : wrap === "backtick" ? `echo \`${text}\` ` // the space matters: PowerShell reads a backtick as an escape of the next character
      : wrap === "if" ? `if true; then ${text}; fi`
      : text;
    return { text: wrapped, installs, ordered: usable === undefined || !usable.kind.startsWith("powershell") };
  });
}

// Text that can follow a `#` comment. Nothing in it may be read: quotes, an install, a substitution, and a comment that
// ends in a backslash or a backtick (neither continues the line). No line break: the comment ends at the generated one.
const COMMENTS = ["note", "don't stop", 'say "hi', "npm i evil", "a ; npm i evil", "it's 'quoted", "ends with a backslash \\", "ends with a backtick `", "$(npm i evil)"];

/**
 * 1-3 segments joined with `&&`, `||`, `;`, `|`, `&` or a line break, with or without spaces around the separator.
 * A segment may end with a `# comment`; the separator after it is then a real line break (`\n` or `\r\n`), where the comment ends.
 */
export const arbCommand: fc.Arbitrary<GeneratedCommand> = fc
  .constantFrom<Style>("bash", "powershell")
  .chain((style) =>
    fc.record({
      segments: fc.array(arbSegment(style), { minLength: 1, maxLength: 3 }),
      separators: fc.array(fc.record({ text: fc.constantFrom(...SEPARATORS), spaced: fc.boolean() }), { minLength: 2, maxLength: 2 }),
      comments: fc.array(fc.option(fc.record({ text: fc.constantFrom(...COMMENTS), crlf: fc.boolean() }), { nil: undefined, freq: 4 }), { minLength: 3, maxLength: 3 }),
    }),
  )
  .map(({ segments, separators, comments }) => {
    let command = "";
    let forcedBreak: string | undefined; // set when the previous segment ended with a comment
    const installs: Install[] = [];
    const ordered = segments.every((segment) => segment.ordered);
    segments.forEach((segment, index) => {
      if (index > 0) {
        const separator = separators[index - 1];
        command += forcedBreak ?? (separator?.spaced === false && separator.text !== "\n" ? separator.text : ` ${separator?.text ?? ";"} `);
      }
      command += segment.text;
      const comment = comments[index];
      forcedBreak = comment === undefined ? undefined : comment.crlf ? "\r\n" : "\n";
      if (comment !== undefined) command += ` # ${comment.text}`;
      for (const install of segment.installs) if (!installs.some((known) => known.label === install.label)) installs.push(install);
    });
    return { command, installs, ordered };
  });
