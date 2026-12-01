// Integration test: runs the built CLI (`node dist/index.js mcp --dir <temp git repo>`) and talks to it with the SDK's stdio client.
// Lists the tools, plays a whole quiz and checks that `.seance/state.json` was written. Needs `npm run build -w @seance/cli` (the root test scripts do it).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES, SeanceStateSchema } from "@seance/core";
import { fixtureSources, makeTempDir, writeFiles } from "./test-support/quiz-fixtures.js";

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function textOf(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map((item) => item.text ?? "").join("");
}

describe("seance mcp over stdio (built CLI)", () => {
  it("lists the tools and runs a whole quiz", async () => {
    // A missing build is a failure, not a skip: the root test scripts build the CLI first.
    expect(existsSync(CLI), "packages/cli/dist/index.js is missing; run npm run build -w @seance/cli").toBe(true);
    const dir = await makeTempDir("seance-mcp-stdio-");
    dirs.push(dir);
    await writeFiles(dir, fixtureSources());
    execFileSync("git", ["init", "--quiet"], { cwd: dir });

    const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp", "--dir", dir], stderr: "pipe" });
    const stderrChunks: string[] = [];
    transport.stderr?.on("data", (chunk) => stderrChunks.push(String(chunk)));
    const client = new Client({ name: "seance-test", version: "1.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());

      const started = JSON.parse(textOf(await client.callTool({ name: "start_quiz", arguments: {} }))) as { quizId: string; questionCount: number; question: { id: string; kind: string } };
      expect(started.quizId).toMatch(/^mq_[0-9a-f]{16}$/);
      let question: { id: string; kind: string } | null = started.question;
      let last: { final?: { saved: boolean; score: number } } = {};
      let answered = 0;
      while (question !== null) {
        const answer = question.kind === "explain" ? { text: "an answer" } : { choiceIndex: 0 };
        const reply = await client.callTool({ name: "submit_answer", arguments: { quizId: started.quizId, questionId: question.id, ...answer } });
        expect(reply.isError).toBeUndefined();
        last = JSON.parse(textOf(reply)) as typeof last & { next: { id: string; kind: string } | null };
        question = (last as { next: { id: string; kind: string } | null }).next;
        answered += 1;
      }
      expect(answered).toBe(started.questionCount);
      expect(last.final?.saved).toBe(true);
      const state = JSON.parse(await readFile(join(dir, ".seance", "state.json"), "utf8")) as unknown;
      expect(SeanceStateSchema.safeParse(state).success).toBe(true);
    } finally {
      await client.close();
    }
    // stderr holds only the one-line-per-call log, and no question or answer text.
    const lines = stderrChunks.join("").split(/\r?\n/).filter((line) => line !== "");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^seance mcp: [a-z_]+ (ok|[a-z-]+) \d+ms$/);
  }, 60_000);
});
