// `seance mcp`: serves the five Seance tools to an MCP client (Kiro) over stdio. The only thing written to stdout is the
// protocol; diagnostics go to stderr. Resolves the project folder once, then runs until the client closes stdin.
import { resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveRoot, type WriteOps } from "../init-fs.js";
import type { GitRunner } from "../git.js";
import { createMcpHandlers } from "../mcp-handlers.js";
import { createSeanceMcpServer } from "../mcp-server.js";
import { isDirectory } from "../quiz-ui.js";

export interface McpOptions {
  dir?: string;
}
export interface McpCommandDeps {
  cwd: string; // used to resolve a relative --dir
  err: (line: string) => void; // stderr
  now: () => Date;
  randomId: () => string;
  version: string;
  stdin?: Readable; // tests: a fake client's pipe (default: process.stdin)
  stdout?: Writable; // tests: a fake client's pipe (default: process.stdout)
  git?: GitRunner; // tests: a fake runner
  fs?: Partial<WriteOps>; // tests only
}

/** Runs `seance mcp`. Returns the exit code when the client closes the connection; never calls `process.exit`. */
export async function runMcp(options: McpOptions, deps: McpCommandDeps): Promise<number> {
  const dir = resolve(deps.cwd, options.dir ?? ".");
  if (!(await isDirectory(dir))) {
    deps.err("seance mcp: --dir is not a folder");
    return 1;
  }
  const root = await resolveRoot(dir);
  const handlers = createMcpHandlers(root, {
    cwd: root,
    err: deps.err,
    now: deps.now,
    randomId: deps.randomId,
    ...(deps.git === undefined ? {} : { git: deps.git }),
    ...(deps.fs === undefined ? {} : { fs: deps.fs }),
  });
  const server = createSeanceMcpServer(handlers, deps.version);
  const stdin = deps.stdin ?? process.stdin;
  const closed = new Promise<void>((done) => {
    server.server.onclose = () => done();
  });
  // The SDK transport does not watch for the end of stdin, so close the server ourselves (requirement 1.7).
  stdin.once("end", () => {
    void server.close();
  });
  await server.connect(new StdioServerTransport(stdin, deps.stdout ?? process.stdout));
  await closed;
  return 0;
}
