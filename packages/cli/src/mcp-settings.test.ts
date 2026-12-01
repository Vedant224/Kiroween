// Checks this repo's own MCP registration (`.kiro/settings/mcp.json`): it runs the built CLI's `mcp` command and auto-approves the five tools.
// The builder could not create the file (the editor's write tool denies `.kiro/settings/`), so these tests skip, loudly named, until it exists.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES } from "@seance/core";

const SETTINGS = fileURLToPath(new URL("../../../.kiro/settings/mcp.json", import.meta.url));
const present = existsSync(SETTINGS);

describe.skipIf(!present)(`.kiro/settings/mcp.json${present ? "" : " (SKIPPED: file not created yet, spec requirement 11.1)"}`, () => {
  const parsed = (present ? JSON.parse(readFileSync(SETTINGS, "utf8")) : {}) as { mcpServers?: Record<string, Record<string, unknown>> };
  const server = parsed.mcpServers?.["seance"];
  it("registers one server named seance that runs packages/cli/dist/index.js mcp", () => {
    expect(Object.keys(parsed.mcpServers ?? {})).toEqual(["seance"]);
    expect(server?.["command"]).toBe("node");
    expect(server?.["args"]).toEqual(["packages/cli/dist/index.js", "mcp"]);
    expect(server?.["disabled"]).toBe(false);
  });
  it("auto-approves exactly the five tools", () => {
    expect([...(server?.["autoApprove"] as string[])].sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });
  it("sets no env and no secrets", () => {
    expect(server).not.toHaveProperty("env");
  });
});
