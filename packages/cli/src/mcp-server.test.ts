// Tests for the MCP server with the SDK's in-memory transport and stub handlers: the tool list and annotations, input checks done by
// the SDK before a handler runs, the error result shape, and `seance mcp` itself (--dir check, closing when stdin ends).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MCP_ERRORS, MCP_TOOL_NAMES, mcpError, type ToolReply } from "@seance/core";
import { runMcp } from "./commands/mcp.js";
import type { McpHandlers } from "./mcp-handlers.js";
import { createSeanceMcpServer } from "./mcp-server.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function stubHandlers(reply: ToolReply = { ok: true, text: '{"stub":true}' }): { [K in keyof McpHandlers]: ReturnType<typeof vi.fn> } & McpHandlers {
  return {
    getProjectContext: vi.fn(async () => reply),
    getDueReviews: vi.fn(async () => reply),
    getDecisions: vi.fn(async () => reply),
    startQuiz: vi.fn(async () => reply),
    submitAnswer: vi.fn(async () => reply),
  } as never;
}

async function connect(handlers: McpHandlers): Promise<Client> {
  const server = createSeanceMcpServer(handlers, "9.9.9");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

describe("the tool list", () => {
  it("lists the five tools with read-only hints on the three read tools", async () => {
    const client = await connect(stubHandlers());
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name).sort();
    expect(readOnly).toEqual(["get_decisions", "get_due_reviews", "get_project_context"]);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(20);
      // strict: unknown keys are rejected by the SDK; submit_answer is loose so its handler can name `choiceNumber` (changed Dec 2 after review)
      expect(tool.inputSchema.additionalProperties === false).toBe(tool.name !== "submit_answer");
    }
    expect(client.getServerVersion()).toMatchObject({ name: "seance", version: "9.9.9" });
  });
});

describe("calling tools", () => {
  it("returns the handler's JSON as one text item", async () => {
    const handlers = stubHandlers();
    const client = await connect(handlers);
    const result = await client.callTool({ name: "get_project_context", arguments: {} });
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: "text", text: '{"stub":true}' }]);
    await client.callTool({ name: "get_decisions", arguments: { count: 2 } });
    expect(handlers.getDecisions).toHaveBeenCalledWith({ count: 2 });
  });
  it("returns an error reply with isError and the fixed text", async () => {
    const client = await connect(stubHandlers(mcpError("unknown-quiz")));
    const result = await client.callTool({ name: "start_quiz", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: MCP_ERRORS["unknown-quiz"] }]);
  });
  it("rejects { count: 11 }, an unknown key and a bad quiz id before any handler runs", async () => {
    const handlers = stubHandlers();
    const client = await connect(handlers);
    expect((await client.callTool({ name: "get_decisions", arguments: { count: 11 } })).isError).toBe(true);
    expect((await client.callTool({ name: "get_decisions", arguments: { extra: 1 } })).isError).toBe(true);
    expect((await client.callTool({ name: "submit_answer", arguments: { quizId: "nope", questionId: "q", choiceNumber: 1 } })).isError).toBe(true);
    expect(handlers.getDecisions).not.toHaveBeenCalled();
    expect(handlers.submitAnswer).not.toHaveBeenCalled();
  });
  // Changed Dec 2 after review: the SDK used to reject `choiceIndex` with its own "unrecognized key" text, which never names `choiceNumber`.
  it("passes a submit_answer call with choiceIndex to the handler, so its error text can name choiceNumber", async () => {
    const handlers = stubHandlers(mcpError("invalid-input"));
    const client = await connect(handlers);
    const args = { quizId: "mq_0123456789abcdef", questionId: "q1", choiceIndex: 0 };
    const result = await client.callTool({ name: "submit_answer", arguments: args });
    expect(handlers.submitAnswer).toHaveBeenCalledWith(args);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("choiceNumber");
    expect(JSON.stringify(result.content)).toContain("choiceIndex is no longer accepted");
  });
  it("rejects an arguments object with more than 64 elements", async () => {
    const handlers = stubHandlers();
    const client = await connect(handlers);
    const many = Object.fromEntries(Array.from({ length: 70 }, (_value, index) => [`k${index}`, index]));
    // No schema of ours accepts that many elements, so the strict schema would reject it too; the SDK's own text tells the two apart.
    const result = await client.callTool({ name: "get_decisions", arguments: many });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("more than the maximum of 64 elements");
    expect(handlers.getDecisions).not.toHaveBeenCalled();
  });
});

describe("seance mcp", () => {
  it("exits 1 with a stderr line when --dir is not a folder", async () => {
    const lines: string[] = [];
    const code = await runMcp(
      { dir: join(tmpdir(), "seance-no-such-folder-xyz") },
      { cwd: process.cwd(), err: (line) => lines.push(line), now: () => new Date(), randomId: () => "mq_0000000000000000", version: "1.0.0" },
    );
    expect(code).toBe(1);
    expect(lines).toEqual(["seance mcp: --dir is not a folder"]);
  });
  it("answers on stdout with protocol messages only and exits 0 when stdin ends", async () => {
    const dir = await mkdtemp(join(tmpdir(), "seance-mcp-run-"));
    dirs.push(dir);
    const stdin = new PassThrough();
    const written: string[] = [];
    const stdout = new Writable({
      write(chunk, _encoding, done) {
        written.push(String(chunk));
        done();
      },
    });
    const finished = runMcp({ dir }, { cwd: process.cwd(), err: () => undefined, now: () => new Date(), randomId: () => "mq_0000000000000000", version: "1.0.0", stdin, stdout });
    const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
    stdin.write(JSON.stringify(request) + "\n");
    await vi.waitFor(() => expect(written.length).toBeGreaterThan(0));
    stdin.end();
    expect(await finished).toBe(0);
    const messages = written.join("").split("\n").filter((line) => line !== "");
    expect(messages.length).toBeGreaterThan(0);
    for (const line of messages) expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    expect(JSON.parse(messages[0] as string)).toMatchObject({ id: 1, result: { serverInfo: { name: "seance", version: "1.0.0" } } });
  });
});
