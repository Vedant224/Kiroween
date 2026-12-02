// The MCP server of `seance mcp` (Task 11): registers the five tools with their strict input schemas and maps each handler's
// ToolReply to an MCP tool result. The handlers hold all the logic; this file only knows the SDK. It writes nothing itself.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { EmptyInputSchema, GetDecisionsInputSchema, MCP_LIMITS, SubmitAnswerInputSchema } from "@seance/core";
import type { ToolReply } from "@seance/core";
import type { McpHandlers } from "./mcp-handlers.js";

/** An MCP tool result: one text item, and `isError` for an error reply (its text is one of the fixed messages). */
function toResult(reply: ToolReply): { content: { type: "text"; text: string }[]; isError?: true } {
  return reply.ok ? { content: [{ type: "text", text: reply.text }] } : { content: [{ type: "text", text: reply.text }], isError: true };
}

/** Builds the server (not connected). `version` is the CLI's version. */
export function createSeanceMcpServer(handlers: McpHandlers, version: string): McpServer {
  const server = new McpServer({ name: "seance", version }, { maxToolInputElements: MCP_LIMITS.maxToolInputElements });
  server.registerTool(
    "get_project_context",
    {
      description: "Returns the project's PROJECT.md, the last sync time, the files of the pending quiz with a structure summary, and how many review cards are due.",
      inputSchema: EmptyInputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => toResult(await handlers.getProjectContext()),
  );
  server.registerTool(
    "get_due_reviews",
    {
      description: "Lists the review cards due today (concepts the developer missed before). Read-only; the developer reviews them with `seance review` in a terminal.",
      inputSchema: EmptyInputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => toResult(await handlers.getDueReviews()),
  );
  server.registerTool(
    "get_decisions",
    {
      description: "Returns the latest entries of DECISIONS.md (what was built, what was chosen and why), newest first. `count` is 1 to 10, default 3.",
      inputSchema: GetDecisionsInputSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => toResult(await handlers.getDecisions(input)),
  );
  server.registerTool(
    "start_quiz",
    {
      description: "Starts a quiz on the latest change and returns the first question. Questions come from the code structure; answers stay on the server until you submit one.",
      inputSchema: EmptyInputSchema,
    },
    async () => toResult(await handlers.startQuiz()),
  );
  server.registerTool(
    "submit_answer",
    {
      description: "Submits the user's answer to the current question: choiceNumber (1-based, the number shown next to the choice) or choiceText (the exact choice text) for a choice question, text for an explain question. Do not send a 0-based index. Returns the result, the next question and, after the last answer, the score.",
      // Loose on purpose (changed Dec 2 after review): the SDK would answer an unknown key such as `choiceIndex` with its own text.
      // The handler parses with the strict schema and returns the fixed `invalid-input` text, which names `choiceNumber`.
      inputSchema: SubmitAnswerInputSchema.loose(),
    },
    async (input) => toResult(await handlers.submitAnswer(input)),
  );
  return server;
}
