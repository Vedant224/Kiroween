// Checks the files of the Kiro power in packages/power: plugin.json fields, the pinned npx spec, the skill's front matter,
// that every tool name in the docs is a real tool, and that the folder has no package.json (it is not an npm workspace).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES } from "@seance/core";

const POWER = fileURLToPath(new URL("../../power/", import.meta.url));
const read = (path: string): string => readFileSync(POWER + path, "utf8");
const toolNamesIn = (text: string): string[] => [...new Set(text.match(/\b(?:get|start|submit)_[a-z_]+\b/g) ?? [])];

describe("packages/power", () => {
  it("has a plugin.json with the required fields", () => {
    const plugin = JSON.parse(read("plugin.json")) as Record<string, unknown>;
    expect(plugin["$schema"]).toBe("https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    expect(plugin["name"]).toBe("seance");
    expect(plugin["name"]).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(plugin["version"]).toBe("0.1.0");
    expect(typeof plugin["description"]).toBe("string");
    expect((plugin["description"] as string).length).toBeGreaterThan(20);
    expect(plugin["author"]).toEqual({ name: "Vedant Hande" });
    expect(plugin["license"]).toBe("MIT");
    expect(plugin["keywords"]).toEqual(expect.arrayContaining(["quiz me", "seance", "spaced repetition"]));
  });
  it("has an mcp.json that starts a pinned seance mcp over stdio", () => {
    const config = JSON.parse(read("mcp.json")) as { $schema?: string; mcpServers?: Record<string, Record<string, unknown>> };
    expect(config.$schema).toBe("https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
    expect(Object.keys(config.mcpServers ?? {})).toEqual(["seance"]);
    const server = config.mcpServers?.["seance"];
    expect(server?.["type"]).toBe("stdio");
    expect(server?.["command"]).toBe("npx");
    const args = server?.["args"] as string[];
    expect(args).toHaveLength(3);
    expect(args[0]).toBe("-y");
    expect(args[1]).toMatch(/^[a-z0-9][a-z0-9-]*@\d+\.\d+\.\d+$/); // pinned, never `latest` or a range
    expect(args[2]).toBe("mcp");
    expect(server).not.toHaveProperty("env");
  });

  it("pins the same seance-cli version that packages/cli/package.json has", () => {
    const config = JSON.parse(read("mcp.json")) as { mcpServers: { seance: { args: string[] } } };
    const cli = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as { name: string; version: string };
    expect(config.mcpServers.seance.args[1]).toBe(`${cli.name}@${cli.version}`);
    expect(cli.name).toBe("seance-cli");
  });
  it("has the quiz-me skill with front matter, short, and only real tool names", () => {
    const text = read("skills/quiz-me/SKILL.md");
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
    expect(match).not.toBeNull();
    const front = match?.[1] ?? "";
    expect(front).toMatch(/^name: quiz-me$/m);
    expect(front).toMatch(/^description: .{20,}$/m);
    expect(text.split(/\r?\n/).length).toBeLessThanOrEqual(40);
    const names = toolNamesIn(text);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(MCP_TOOL_NAMES as readonly string[]).toContain(name);
    expect(names).toEqual(expect.arrayContaining(["start_quiz", "submit_answer"]));
  });
  // Changed Dec 2 after manual test: the skill told the agent to number choices from 0 and to send `choiceIndex`.
  it("tells the agent to show the tool's choice numbers and send choiceNumber or choiceText, never choiceIndex", () => {
    const text = read("skills/quiz-me/SKILL.md");
    expect(text).toContain("choiceNumber");
    expect(text).toContain("choiceText");
    expect(text).toContain("never subtract 1");
    expect(text).not.toMatch(/choiceIndex|numbered from 0|0-based/);
    expect(read("dev.kiro/INSTRUCTIONS.md")).toContain("agent selector");
  });
  it("has short instructions that name the five tools and say nothing goes over the network", () => {
    const text = read("dev.kiro/INSTRUCTIONS.md");
    expect(text.trimEnd().split(/\r?\n/).length).toBeLessThanOrEqual(20);
    expect(toolNamesIn(text).sort()).toEqual([...MCP_TOOL_NAMES].sort());
    expect(text).toContain("no network requests");
  });
  it("has no package.json (it is not an npm workspace)", () => {
    expect(existsSync(POWER + "package.json")).toBe(false);
    expect(readdirSync(POWER).sort()).toEqual(["dev.kiro", "mcp.json", "plugin.json", "skills"]);
  });
});
