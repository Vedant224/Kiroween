// Tests for the dependency guard: the E4 table on classifyShellCommand and on the real script, the script-only cases,
// P9 (classifyShellCommand properties) and P10 (the real script agrees with the function). Spawning `node` is test-only I/O.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import { DEPENDENCY_GUARD_SCRIPT, classifyShellCommand, guardMessage } from "./dependency-guard.js";
import { POOL_NAMES, arbCommand } from "./test-support/arb-command.js";

let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "seance-guard-"));
  mkdirSync(join(dir, ".kiro", "seance"), { recursive: true });
  mkdirSync(join(dir, ".seance"), { recursive: true });
  writeFileSync(join(dir, ".kiro", "seance", "dependency-guard.mjs"), DEPENDENCY_GUARD_SCRIPT);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Runs the real script in the temp folder with `stdin` as the hook payload. */
function runGuard(stdin: string) {
  const result = spawnSync(process.execPath, [join(dir, ".kiro", "seance", "dependency-guard.mjs")], {
    cwd: dir,
    input: stdin,
    encoding: "utf8",
    timeout: 20_000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function setConfigText(text: string): void {
  writeFileSync(join(dir, ".seance", "config.json"), text);
}

function setAllow(allow: string[]): void {
  setConfigText(JSON.stringify({ schemaVersion: 1, dependencyGuard: { allow } }));
}

function eventFor(command: string): string {
  return JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "execute_pwsh", tool_input: { command } });
}

const E4: readonly { command: string; allow: string[]; verdict: "allow" | "block"; packages: string[] }[] = [
  { command: "npm install", allow: [], verdict: "allow", packages: [] },
  { command: "npm ci", allow: [], verdict: "allow", packages: [] },
  { command: "npm install --save-exact", allow: [], verdict: "allow", packages: [] },
  { command: "npm install zod", allow: [], verdict: "block", packages: ["zod"] },
  { command: "npm i -D vitest@5.1.1", allow: [], verdict: "block", packages: ["vitest"] },
  { command: "cd web && pnpm add react react-dom", allow: [], verdict: "block", packages: ["react", "react-dom"] },
  { command: "yarn add @scope/pkg@1.2.3", allow: [], verdict: "block", packages: ["@scope/pkg"] },
  { command: "npm install -w packages/cli commander@15.1.0", allow: [], verdict: "block", packages: ["commander"] },
  { command: "npm install -w packages/cli", allow: [], verdict: "allow", packages: [] },
  { command: "C:\\nodejs\\NPM.cmd install zod", allow: [], verdict: "block", packages: ["zod"] },
  { command: "CI=1 npm i zod; npm i zod", allow: [], verdict: "block", packages: ["zod"] },
  { command: "npm ci&&bun add hono", allow: [], verdict: "block", packages: ["hono"] },
  { command: "npm install zod", allow: ["zod"], verdict: "allow", packages: [] },
  { command: "npm run install-deps", allow: [], verdict: "allow", packages: [] },
  { command: 'echo "npm install zod"', allow: [], verdict: "allow", packages: [] },
  { command: 'git commit -m "npm i x"', allow: [], verdict: "allow", packages: [] },
  { command: "npx -y create-vite", allow: [], verdict: "allow", packages: [] },
  // Found during build (requirements open questions 29-30): extra cases for the rules the E4 table does not cover.
  { command: "pnpm add -w zod", allow: [], verdict: "block", packages: ["zod"] },
  { command: "pnpm --filter web add react", allow: [], verdict: "block", packages: ["react"] },
  { command: "yarn --cwd web add react", allow: [], verdict: "block", packages: ["react"] },
  { command: "npm install 2>&1 | tail -5", allow: [], verdict: "allow", packages: [] },
  { command: "npm i zod > out.log", allow: [], verdict: "block", packages: ["zod"] },
  { command: "npm i zod left-pad @scope/pkg zod", allow: ["left-pad"], verdict: "block", packages: ["zod", "@scope/pkg"] },
  { command: "constructor install zod", allow: [], verdict: "allow", packages: [] },
  { command: "", allow: [], verdict: "allow", packages: [] },
  ...reviewRows(),
  ...installLikeRows(),
  ...finalReviewRows(),
];

/** The E4 rows added after the Task 5 review (S2 bypasses, S3 false blocks): see design "E4 Guard". */
function reviewRows(): { command: string; allow: string[]; verdict: "allow" | "block"; packages: string[] }[] {
  const block = (command: string, packages: string[] = ["x"], allow: string[] = []) => ({ command, allow, verdict: "block" as const, packages });
  const allow = (command: string) => ({ command, allow: [] as string[], verdict: "allow" as const, packages: [] as string[] });
  return [
    // yarn sub-command forms
    block("yarn global add x"),
    block("yarn workspace web add react", ["react"]),
    // sudo and env flags
    block("sudo -E npm i x"),
    block("sudo -u bob npm i x"),
    block("sudo -Eu bob npm i x"),
    block("sudo --user bob npm i x"),
    block("sudo -- npm i x"),
    block("env -i npm i x"),
    block("env -u NAME npm i x"),
    // leading wrappers
    block("command npm i x"),
    block("time npm i x"),
    block("nohup npm i x"),
    block("exec npm i x"),
    block("builtin npm i x"),
    block("noglob npm i x"),
    block("! npm i x"),
    // parentheses, braces, substitution, backticks
    block("(npm i x)"),
    block("{ npm i x; }"),
    block("echo $(npm i x)"),
    block("echo `npm i x`"),
    // shell keywords
    block("if true; then npm i x; fi"),
    block("while true; do npm i x; done"),
    // redirection with &
    block("npm i 2>&1 zod", ["zod"]),
    block("npm i zod &>log", ["zod"]),
    allow("npm ci >&2"),
    allow("npm install 2>&1 | tail -5"),
    // non-registry specs are blocked even when the name is allowed, and reported as written
    block("npm i zod@npm:evil", ["zod@npm:evil"], ["zod"]),
    block("npm i zod@github:evil/repo", ["zod@github:evil/repo"], ["zod"]),
    block("npm i git+https://example.com/x.git", ["git+https://example.com/x.git"]),
    block("npm i https://example.com/x.tgz", ["https://example.com/x.tgz"]),
    block("npm i github:x/y", ["github:x/y"]),
    block("npm i x/y", ["x/y"]),
    block("npm i zod@1.0.0 left-pad", ["left-pad"], ["zod"]),
    // local paths download nothing
    allow("npm i ./x"),
    allow("npm i ../x"),
    allow("npm i /abs/x"),
    allow("npm i C:\\x"),
    allow("npm i file:../x"),
    allow("npm i zod@file:../x"),
    // value flags (S3): these are lockfile installs
    allow("npm install --omit dev"),
    allow("npm install --loglevel error"),
    allow("npm install --install-strategy hoisted"),
    allow("npm install ./local-pkg"),
    allow("pnpm install --reporter silent"),
    allow("pnpm install --filter web"),
    block("npm i --registry=https://r.example zod", ["zod"]),
    block("npm i --omit dev zod", ["zod"]),
    block("pnpm add --reporter silent zod", ["zod"]),
    block("bun add --backend hardlink hono", ["hono"]),
    ...reReviewRows(),
  ];
}

/** The E4 rows added after the Task 5 re-review: continuations, escapes, more wrappers, yarn foreach, `~` paths, fetch flags. */
function reReviewRows(): { command: string; allow: string[]; verdict: "allow" | "block"; packages: string[] }[] {
  const block = (command: string, packages: string[] = ["x"], allow: string[] = []) => ({ command, allow, verdict: "block" as const, packages });
  const allow = (command: string) => ({ command, allow: [] as string[], verdict: "allow" as const, packages: [] as string[] });
  const tick = "`"; // a backtick; written like this so the rows below stay readable
  return [
    // Line continuations: PowerShell backtick and bash backslash, with LF and CRLF (the first re-review blocker)
    block(`npm install -D ${tick}\nvitest ${tick}\nzod`, ["vitest", "zod"]),
    block(`npm install -D ${tick}\r\nvitest ${tick}\r\nzod`, ["vitest", "zod"]),
    block("npm install -D \\\nvitest \\\nzod", ["vitest", "zod"]),
    block("npm install -D \\\r\nvitest \\\r\nzod", ["vitest", "zod"]),
    block(`npm ${tick}\ninstall zod`, ["zod"]),
    block(`sudo ${tick}\n  npm i zod`, ["zod"]),
    allow("npm install \\\n  --omit dev"),
    allow("npm install \\\r\n  --omit dev"),
    allow(`npm install ${tick}\n  --omit dev`),
    allow(`npm install ${tick}\r\n  --omit dev`),
    block("np\\\nm i x"), // bash joins the word into `npm`
    // A continuation in one shell is a line end in the other: the other reading must still be checked
    block("echo a \\\nnpm i x"), // PowerShell runs `npm i x`
    block(`echo a ${tick}\nnpm i x`), // bash runs `npm i x` in a substitution
    // Escapes (the first re-review should-fix): posix
    block('echo \\" ; npm i left-pad', ["left-pad"]),
    block("echo it\\'s ; npm i left-pad", ["left-pad"]),
    block('echo "say \\"hi\\"" ; npm i x'),
    block('echo "a \\" b" ; npm i x'), // `\"` keeps the string open in bash; without it both readings would swallow the `npm i x`
    allow('echo "x\\\\" "; npm i y"'), // `\\` inside double quotes closes nothing: both strings stay closed
    // Escapes: PowerShell backtick
    block(`echo ${tick}" ; npm i x`),
    block(`echo "a ${tick}" ; npm i x"`), // the PowerShell reading keeps the string open, the POSIX one closes it
    block(`echo "a ${tick}" b" ; npm i x`), // backtick-quote keeps the string open in PowerShell; without it both readings would swallow the `npm i x`
    // Each reading ends a string the other does not: blocked, because either reading blocks (open question 48)
    block('echo "C:\\" ; npm i x'),
    block('git commit -m "a \\" ; npm i x"'),
    // Windows paths and `~` paths keep their backslashes
    block("C:\\nodejs\\NPM.cmd install zod", ["zod"]),
    allow("npm i C:\\x"),
    allow("npm i ~/x"),
    allow("npm i ~\\x"),
    // More wrappers
    block("nice npm i x"),
    block("nice -n 5 npm i x"),
    block("nice -n5 npm i x"),
    block("nice -5 npm i x"),
    block("nice --adjustment=5 npm i x"),
    block("nice --adjustment 5 npm i x"),
    block("timeout 60 npm i x"),
    block("timeout -k 5 60 npm i x"),
    block("timeout -s TERM -k 5 60 npm i x"),
    block("timeout --signal TERM 60 npm i x"),
    block("stdbuf -oL npm i x"),
    block("stdbuf -o L -e 0 npm i x"),
    block("stdbuf --output=L npm i x"),
    block("ionice -c 3 npm i x"),
    block("ionice -c3 -n 7 npm i x"),
    block("nice ionice -c 3 sudo npm i x"),
    allow("nice -n 5 npm install"),
    allow("timeout 60 npm ci"),
    allow("echo zod | xargs npm i"), // known gap (open question 16): the names come from stdin
    // yarn workspaces foreach
    block("yarn workspaces foreach -A add x"),
    block("yarn workspaces foreach --include web -pt add react left-pad", ["react", "left-pad"]),
    allow("yarn workspaces foreach -A run build"),
    allow("yarn workspaces foreach -A add"),
    // npm fetch flags take a value
    allow("npm install --fetch-timeout 5000"),
    allow("npm install --fetch-retries 3"),
    allow("npm install --fetch-retry-mintimeout 1000"),
    allow("npm install --fetch-retry-maxtimeout 2000"),
    block("npm i --fetch-retries 3 zod", ["zod"]),
  ];
}

/** The E4 rows added after the Vedant decision of Nov 29 (open question 49): pnpm recursive, npm link, npm install-test, npm install-ci-test. */
function installLikeRows(): { command: string; allow: string[]; verdict: "allow" | "block"; packages: string[] }[] {
  const block = (command: string, packages: string[] = ["x"], allow: string[] = []) => ({ command, allow, verdict: "block" as const, packages });
  const allow = (command: string) => ({ command, allow: [] as string[], verdict: "allow" as const, packages: [] as string[] });
  return [
    // pnpm recursive and its aliases
    ...["pnpm recursive add x", "pnpm multi add x", "pnpm m add x", "pnpm -r add x", "pnpm recursive install x", "pnpm m i x", "pnpm recursive --filter web add -D x"].map((c) => block(c)),
    ...["pnpm recursive add", "pnpm multi add", "pnpm m add", "pnpm recursive install", "pnpm m i", "pnpm recursive run build", "pnpm m exec echo"].map(allow),
    // npm link and ln
    ...["npm link x", "npm ln x", "npm lin x"].map((c) => block(c)),
    block("npm link x@1.2.3"),
    ...["npm link", "npm ln", "npm link ../x", "npm link ."].map(allow),
    { command: "npm link x", allow: ["x"], verdict: "allow" as const, packages: [] as string[] },
    block("npm link github:x/y", ["github:x/y"], ["x"]),
    // npm install-test and it
    ...["npm install-test x", "npm it x", "npm install-t x"].map((c) => block(c)),
    block("npm install-test x@1.2.3"),
    ...["npm install-test", "npm it", "npm it -- --coverage", "npm install-test --ignore-scripts"].map(allow),
    // npm install-ci-test and cit: `npm ci` takes no names, but a named spec after these is still treated as a package (open question 49 b)
    ...["npm install-ci-test x", "npm cit x", "npm sit x", "npm si x", "npm clean-install-test x", "npm install-ci- x"].map((c) => block(c)),
    ...["npm install-ci-test", "npm cit", "npm cit --ignore-scripts", "npm ci x"].map(allow),
    // inside prefixes and chains
    ...["sudo npm link x", "CI=1 npm it x", "cd web && pnpm m add x"].map((c) => block(c)),
    // `install-c` and `install-cl` are `ci` and `install-clean` in npm, not the test form
    ...["npm install-c x", "npm install-cl x"].map(allow),
  ];
}

/** The E4 rows added after the Task 5 final review (open question 50): `#` comments, PowerShell block comments, `$'...'`, a lone CR. */
function finalReviewRows(): { command: string; allow: string[]; verdict: "allow" | "block"; packages: string[] }[] {
  const block = (command: string, packages: string[] = ["x"], allow: string[] = []) => ({ command, allow, verdict: "block" as const, packages });
  const allow = (command: string) => ({ command, allow: [] as string[], verdict: "allow" as const, packages: [] as string[] });
  const tick = "`";
  return [
    // A `'` inside a comment must not open a quote; the line break ends the comment and the segment
    block("echo hi # don't\nnpm i x"), // the repro
    block("echo hi # don't\r\nnpm i x"),
    block("echo hi # don't\rnpm i x"),
    block("echo hi # c \\\nnpm i x"), // a backslash at the end of a comment is not a continuation
    block(`echo hi # c ${tick}\nnpm i x`), // nor is a backtick
    block("echo a;# c\nnpm i x"),
    block("echo hi # don't\r\nnpm i x # npm i y"), // the comment on the last line hides `npm i y`
    allow("npm install # comment"),
    allow(`npm install # it's "x`),
    allow("# npm i x"),
    allow("npm i ./x # npm i y"),
    // A `#` inside a word is an ordinary character
    block("npm i zod#x", ["zod#x"]),
    { command: "npm i zod#x", allow: ["zod#x"], verdict: "allow", packages: [] },
    block("echo ''#x ; npm i x"), // a quote opened the word, so this `#` is not a comment
    allow("echo a#b ' ; npm i x"), // not a comment: the quote opens and swallows the rest
    allow("echo C:\\x#y ' ; npm i x"),
    // PowerShell block comments (measured on Windows PowerShell 5.1): only at the start of a word
    block("echo a <# don't #> ; npm i x"),
    block("echo a <# it's\nmulti #> ; npm i x"),
    allow("echo a<# ' #>b ; npm i x"),
    // Bash ANSI-C strings: `\'` and `\\` are escapes, an unescaped `'` closes
    block("echo $'a\\'b' ; npm i x"),
    block("echo $'a\\\\' ; npm i x"),
    block('echo "$\'" ; npm i x'), // inside double quotes `$'` is nothing special
    block("$'npm' i x"),
    block("npm i $'zod'", ["zod", "$zod"]), // posix reading `zod`, PowerShell reading `$zod`
    block("npm i $'zod'", ["zod"], ["$zod"]),
    // A lone CR after a PowerShell backtick is a continuation, so no `\r` ends up in a name
    block(`npm i ${tick}\rzod`, ["zod"]),
    block(`npm install -D ${tick}\rvitest`, ["vitest"]),
    allow(`npm install ${tick}\r--omit dev`),
  ];
}

describe("classifyShellCommand (E4)", () => {
  for (const row of E4) {
    it(`${row.verdict}s ${JSON.stringify(row.command)} with allow ${JSON.stringify(row.allow)}`, () => {
      expect(classifyShellCommand(row.command, row.allow)).toEqual({ verdict: row.verdict, packages: row.packages });
    });
  }

  it("keeps an unterminated quote together as one token", () => {
    expect(classifyShellCommand('echo "npm i zod', [])).toEqual({ verdict: "allow", packages: [] });
  });

  it("splits at a line break outside quotes but not inside", () => {
    expect(classifyShellCommand("echo hi\nnpm i zod", []).packages).toEqual(["zod"]);
    expect(classifyShellCommand('echo "hi\nnpm i zod"', []).verdict).toBe("allow");
  });
});

describe("guardMessage", () => {
  it("names the packages, tells the agent to ask the user and not to try another way", () => {
    const message = guardMessage(["zod", "@scope/pkg"]);
    expect(message).toContain("adds: zod, @scope/pkg.");
    expect(message).toContain("Ask the user first");
    expect(message).toContain("Do not try another way to install it.");
    expect(message).not.toContain("\n");
  });
});

describe("the real script (E4 table and script-only cases)", () => {
  it(
    "gives the E4 verdicts as exit codes and blocks with the guard message on stderr",
    () => {
      for (const row of E4) {
        setAllow(row.allow);
        const run = runGuard(eventFor(row.command));
        const label = JSON.stringify(row.command);
        expect(run.status, label).toBe(row.verdict === "block" ? 2 : 0);
        expect(run.stderr, label).toBe(row.verdict === "block" ? guardMessage(row.packages) : "");
        expect(run.stdout, label).toBe("");
      }
    },
    180_000,
  );

  it(
    "exits 0 and prints nothing when stdin is empty, not JSON, or has no command",
    () => {
      setAllow([]);
      for (const stdin of ["", "not json", "null", "[]", "42", "{}", JSON.stringify({ tool_input: {} }), JSON.stringify({ tool_input: { command: 5 } })]) {
        const run = runGuard(stdin);
        expect(run.status, JSON.stringify(stdin)).toBe(0);
        expect(run.stderr, JSON.stringify(stdin)).toBe("");
      }
    },
    30_000,
  );

  it("reads the older toolArgs spelling of the payload", () => {
    setAllow([]);
    const run = runGuard(JSON.stringify({ toolArgs: { command: "npm i zod" } }));
    expect(run.status).toBe(2);
    expect(run.stderr).toBe(guardMessage(["zod"]));
  });

  it("exits 0 when stdin is larger than 100 KB (padding fails open, open question 16)", () => {
    setAllow([]);
    const big = JSON.stringify({ tool_input: { command: "npm i zod", padding: "x".repeat(200 * 1024) } });
    expect(runGuard(big).status).toBe(0);
  });

  it("exits 0 within about 5 s when stdin stays open and sends nothing (3 s stdin timeout)", async () => {
    setAllow([]);
    const started = Date.now();
    // stdio "pipe" keeps the child's stdin open: this test never ends it.
    const child = spawn(process.execPath, [join(dir, ".kiro", "seance", "dependency-guard.mjs")], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    const guard = setTimeout(() => child.kill(), 12_000);
    const status = await new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    clearTimeout(guard);
    expect(status).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 15_000);

  it("uses an empty allow list when the config is missing, not JSON, or has a non-array allow", () => {
    for (const config of [undefined, "{", JSON.stringify({ dependencyGuard: { allow: "zod" } }), JSON.stringify({ dependencyGuard: { allow: ["zod", 5] } }), "null"]) {
      if (config === undefined) rmSync(join(dir, ".seance", "config.json"), { force: true });
      else setConfigText(config);
      const run = runGuard(eventFor("npm i zod"));
      expect(run.status, String(config)).toBe(2);
    }
  });

  it("allows a package that the config lists", () => {
    setAllow(["zod"]);
    expect(runGuard(eventFor("npm i zod")).status).toBe(0);
  });

  it("ignores a config larger than 256 KB", () => {
    setConfigText(JSON.stringify({ dependencyGuard: { allow: ["zod"] }, padding: "x".repeat(300 * 1024) }));
    expect(runGuard(eventFor("npm i zod")).status).toBe(2);
  });
});

/** The verdict must name exactly `expected`; in that order unless `ordered` is false (a backtick continuation, open question 48). */
function expectVerdict(actual: { verdict: string; packages: string[] }, expected: string[], ordered: boolean): void {
  if (expected.length === 0) {
    expect(actual).toEqual({ verdict: "allow", packages: [] });
    return;
  }
  expect(actual.verdict).toBe("block");
  expect(ordered ? actual.packages : [...actual.packages].sort()).toEqual(ordered ? expected : [...expected].sort());
}

describe("P9: classifyShellCommand properties", () => {
  it("never throws, also on very long strings", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (command) => {
        expect(() => classifyShellCommand(command, [])).not.toThrow();
      }),
    );
    fc.assert(
      fc.property(fc.string({ minLength: 10_000, maxLength: 10_000 }), (command) => {
        expect(() => classifyShellCommand(command, [])).not.toThrow();
      }),
      { numRuns: 20 },
    );
  });

  it("never throws on commands made of install words and odd characters", () => {
    const word = fc.constantFrom("npm", "constructor", "__proto__", "install", "i", "-w", "--filter", "@", "@@x", "\"", "'", "&", "|", ";", "\n", " ", "2>", ">", "(", ")", "{", "}", "`", "$(", "&>", ">&", "sudo", "-u", "env", "!", "yarn", "global", "workspace", "github:x/y", "x/y", "zod@npm:e");
    fc.assert(
      fc.property(fc.array(word, { maxLength: 20 }), (words) => {
        expect(() => classifyShellCommand(words.join(" "), [])).not.toThrow();
      }),
    );
  });

  it("blocks exactly the installed names that are not allowed and every non-registry spec, in first-seen order without duplicates", () => {
    fc.assert(
      fc.property(arbCommand, fc.subarray([...POOL_NAMES, "unrelated"]), ({ command, installs, ordered }, allow) => {
        const expected = installs.filter((install) => install.always || !allow.includes(install.label)).map((install) => install.label);
        expectVerdict(classifyShellCommand(command, allow), expected, ordered);
      }),
      { numRuns: 300 },
    );
  });

  it("allows every generated command when all names are allowed, unless it has a non-registry spec", () => {
    fc.assert(
      fc.property(arbCommand, ({ command, installs, ordered }) => {
        const always = installs.filter((install) => install.always).map((install) => install.label);
        expectVerdict(classifyShellCommand(command, POOL_NAMES), always, ordered);
      }),
      { numRuns: 300 },
    );
  });
});

describe("P10: the real script agrees with classifyShellCommand", () => {
  it(
    "gives the same exit code and stderr for generated commands and allow lists",
    () => {
      fc.assert(
        fc.property(arbCommand, fc.subarray([...POOL_NAMES]), ({ command }, allow) => {
          setAllow(allow);
          const expected = classifyShellCommand(command, allow);
          const run = runGuard(eventFor(command));
          expect(run.status).toBe(expected.verdict === "block" ? 2 : 0);
          expect(run.stderr).toBe(expected.verdict === "block" ? guardMessage(expected.packages) : "");
        }),
        { numRuns: 30 },
      );
    },
    120_000,
  );
});
