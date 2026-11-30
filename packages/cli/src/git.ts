// Finds `git` and runs it for `seance sync`: an absolute program path, execFile with an argument array (never a shell),
// a timeout and an output cap. The runner never throws; it returns a result that says why a call failed.
import { execFile, type ExecFileException } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
export type GitResult = { ok: true; stdout: string } | { ok: false; reason: "not-found" | "failed" | "timeout" | "too-large" };
/** Runs one git sub-command with its arguments (without the leading `-c core.fsmonitor=false`, the runner adds it). */
export type GitRunner = (args: readonly string[]) => Promise<GitResult>;
export interface GitRunnerOptions {
  gitPath?: string; // default: `git` found on PATH. Absolute: used as given (tests point it at a fake program). Relative: looked up on PATH.
  prefixArgs?: string[]; // tests only: placed before `-c core.fsmonitor=false` (for example a Node script path)
  env?: NodeJS.ProcessEnv; // extra environment variables (tests set an empty global git config)
  platform?: NodeJS.Platform; // default process.platform; tests only
  timeoutMs?: number; // default 10 000
}
export interface FindGitOptions {
  env?: NodeJS.ProcessEnv; // default process.env
  platform?: NodeJS.Platform; // default process.platform
  name?: string; // default "git"
  isProgram?: (fullPath: string) => Promise<boolean>; // default: a regular file, and executable on POSIX
}
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 1_048_576;
/** What went wrong, from the error `execFile` reports. */
function reasonOf(error: ExecFileException): "not-found" | "failed" | "timeout" | "too-large" {
  if (error.code === "ENOENT") return "not-found";
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "too-large";
  if (error.killed === true) return "timeout";
  return "failed";
}
/** True for a regular file; on POSIX it must also be executable. */
async function isRealProgram(fullPath: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    if (!(await stat(fullPath)).isFile()) return false;
    if (platform !== "win32") await access(fullPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
/** The value of PATH; on Windows the key may be written `Path`. */
function pathValue(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform !== "win32") return env["PATH"] ?? "";
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  return key === undefined ? "" : (env[key] ?? "");
}
/**
 * Finds a program on PATH and returns its absolute path. Entries that are empty or not absolute are skipped on every platform,
 * so a `.` entry can never make the target folder's own `git` run. On Windows only `<name>.exe` counts (a `.cmd` needs a shell).
 */
export async function findGit(options: FindGitOptions = {}): Promise<string | undefined> {
  const platform = options.platform ?? process.platform;
  const win = platform === "win32";
  const flavour = win ? path.win32 : path.posix;
  const fileName = `${options.name ?? "git"}${win ? ".exe" : ""}`;
  const isProgram = options.isProgram ?? ((fullPath: string) => isRealProgram(fullPath, platform));
  for (const rawEntry of pathValue(options.env ?? process.env, platform).split(flavour.delimiter)) {
    const entry = win ? rawEntry.trim().replace(/^"(.*)"$/s, "$1") : rawEntry;
    if (entry === "" || !flavour.isAbsolute(entry)) continue;
    const candidate = flavour.join(entry, fileName);
    if (await isProgram(candidate)) return candidate;
  }
  return undefined;
}
/** The program to run: an absolute `gitPath` as given, a relative one or the default looked up on PATH. */
function resolveProgram(options: GitRunnerOptions): Promise<string | undefined> {
  const platform = options.platform ?? process.platform;
  const given = options.gitPath;
  if (given !== undefined && (path.win32.isAbsolute(given) || path.posix.isAbsolute(given))) return Promise.resolve(given);
  return findGit({ env: { ...process.env, ...options.env }, platform, ...(given === undefined ? {} : { name: given }) });
}
/**
 * Makes a git runner for one folder. git is looked up once (on the first call) as an absolute path, because on Windows a bare
 * `git` is also searched for in the working folder. `core.fsmonitor` is turned off because it can start a program from the
 * repo's config, and `GIT_OPTIONAL_LOCKS=0` stops git from writing to the index while it only reads.
 */
export function createGitRunner(cwd: string, options: GitRunnerOptions = {}): GitRunner {
  const prefix = options.prefixArgs ?? [];
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let program: Promise<string | undefined> | undefined;
  return async (args) => {
    program ??= resolveProgram(options);
    const gitPath = await program;
    if (gitPath === undefined) return { ok: false, reason: "not-found" };
    return new Promise<GitResult>((resolve) => {
      try {
        execFile(
          gitPath,
          [...prefix, "-c", "core.fsmonitor=false", ...args],
          {
            cwd,
            timeout,
            maxBuffer: MAX_OUTPUT_BYTES,
            windowsHide: true,
            encoding: "utf8",
            env: { ...process.env, ...options.env, GIT_OPTIONAL_LOCKS: "0" },
          },
          (error, stdout) => {
            if (error === null) resolve({ ok: true, stdout });
            else resolve({ ok: false, reason: reasonOf(error) });
          },
        );
      } catch {
        resolve({ ok: false, reason: "failed" }); // execFile throws for a bad argument such as a NUL in a path
      }
    });
  };
}
