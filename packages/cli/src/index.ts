#!/usr/bin/env node
// Entry point of the `seance` command: builds the commander program and wires `init`, `sync`, `quiz`, `review` and `mcp` to the real terminal.
// One file per command in ./commands. `mcp` writes only protocol messages to stdout and its log lines to stderr.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Command } from "commander";
import { runInit, type InitOptions } from "./commands/init.js";
import { runMcp, type McpOptions } from "./commands/mcp.js";
import { runQuiz, type QuizOptions } from "./commands/quiz.js";
import { runReview, type ReviewOptions } from "./commands/review.js";
import { runSync, type SyncOptions } from "./commands/sync.js";
import { createInquirerPrompter } from "./prompter.js";

/** The version in this package's package.json (one folder above both `src/` and `dist/`). */
async function readVersion(): Promise<string> {
  const text = await readFile(new URL("../package.json", import.meta.url), "utf8");
  const parsed: unknown = JSON.parse(text);
  const version = typeof parsed === "object" && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
  return typeof version === "string" ? version : "0.0.0";
}

async function main(): Promise<void> {
  const version = await readVersion();
  const program = new Command();
  program.name("seance").description("Rules for AI agents, a self-updating PROJECT.md, and quizzes on what the AI built.").version(version);

  program
    .command("init")
    .description("Set up agent rules, PROJECT.md, hooks and the dependency guard for a project")
    .option("--dir <path>", "folder to set up (default: the current folder)")
    .option("--yes", "ask nothing; use flags, stored answers, detected values and defaults")
    .option("--dry-run", "show what would be written and write nothing")
    .option("--targets <list>", "comma-separated: kiro, agents-md (default: both)")
    .option("--gate <mode>", "learning gate: off, soft or strict (default: strict)")
    .option("--name <text>", "project name")
    .option("--description <text>", "what the project does, in one sentence")
    .option("--audience <text>", "who will use it")
    .option("--language <name>", "TypeScript or JavaScript")
    .option("--framework <name>", "main framework")
    .option("--package-manager <name>", "npm, pnpm, yarn or bun")
    .option("--test-runner <name>", "vitest, jest, node:test, mocha or none")
    .option("--experience <level>", "beginner, intermediate or experienced")
    .option("--out-of-scope <text>", "what the AI must not build")
    .option("--conventions <text>", "extra rules for the AI")
    .action(async (options: InitOptions) => {
      process.exitCode = await runInit(options, {
        cwd: process.cwd(),
        prompter: createInquirerPrompter(),
        isTTY: process.stdin.isTTY === true,
        out: (line) => console.log(line),
        version,
      });
    });

  program
    .command("sync")
    .description("Update PROJECT.md and save a quiz on the latest change")
    .option("--dir <path>", "project folder (default: the current folder)")
    .option("--dry-run", "show the new auto section and write nothing")
    .action(async (options: SyncOptions) => {
      process.exitCode = await runSync(options, { cwd: process.cwd(), out: (line) => console.log(line), now: () => new Date() });
    });
  program
    .command("quiz")
    .description("Quiz yourself on the latest change")
    .option("--dir <path>", "project folder (default: the current folder)")
    .option("--offline", "make questions from the code structure only; send nothing to an AI provider")
    .action(async (options: QuizOptions) => {
      process.exitCode = await runQuiz(options, {
        cwd: process.cwd(),
        out: (line) => console.log(line),
        prompter: createInquirerPrompter(),
        isTTY: process.stdin.isTTY === true,
        now: () => new Date(),
        env: process.env,
      });
    });
  program
    .command("review")
    .description("Review missed concepts that are due")
    .option("--dir <path>", "project folder (default: the current folder)")
    .option("--offline", "grade explain cards by keywords; send nothing to an AI provider")
    .action(async (options: ReviewOptions) => {
      process.exitCode = await runReview(options, {
        cwd: process.cwd(),
        out: (line) => console.log(line),
        prompter: createInquirerPrompter(),
        isTTY: process.stdin.isTTY === true,
        now: () => new Date(),
        env: process.env,
      });
    });
  program
    .command("mcp")
    .description("Serve the Seance tools to an AI agent over MCP (stdio)")
    .option("--dir <path>", "project folder (default: the current folder)")
    .action(async (options: McpOptions) => {
      process.exitCode = await runMcp(options, {
        cwd: process.cwd(),
        err: (line) => process.stderr.write(`${line}\n`),
        now: () => new Date(),
        randomId: () => `mq_${randomBytes(8).toString("hex")}`,
        version,
      });
    });
  await program.parseAsync(process.argv);
}

main().catch((error: unknown) => {
  console.error(`seance: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
