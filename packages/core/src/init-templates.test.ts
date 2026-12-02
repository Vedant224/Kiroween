// Tests for renderInitFiles: example cases (E8), a snapshot, and properties P3 (shape and size) and P4 (markers and headings).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { z } from "zod";
import { DEPENDENCY_GUARD_SCRIPT } from "./dependency-guard.js";
import { CHECKLIST_IDS, InitAnswersSchema, cleanAnswerText, type ChecklistId, type InitAnswers } from "./init-checklist.js";
import { parseDecisionLog } from "./decision-log.js";
import { DECISIONS_TEMPLATE, renderInitFiles, type RenderedUnit } from "./init-templates.js";
import { AUTO_END, AUTO_START, RULES_END, RULES_START, findBlock } from "./markers.js";
import { MCP_TOOL_NAMES } from "./mcp-tools.js";
import type { InitSettings, SeanceConfig } from "./seance-config.js";
import { arbAnswers, arbSettings } from "./test-support/arb-answers.js";

const BOTH: InitSettings = { targets: ["kiro", "agents-md"], gateMode: "strict", version: "0.0.0-test" };

const FULL: Record<ChecklistId, string> = {
  projectName: "todo-app",
  description: "A small todo list for students",
  audience: "Classmates or a bootcamp cohort",
  language: "TypeScript",
  framework: "React",
  packageManager: "npm",
  testRunner: "vitest",
  experience: "beginner",
  outOfScope: "No user accounts",
  conventions: "Use named exports",
};

/** Answers with source `user` for the given values; ids not listed are left out. */
function answersOf(values: Partial<Record<ChecklistId, string>>): InitAnswers {
  const answers: InitAnswers = {};
  for (const id of CHECKLIST_IDS) {
    const value = values[id];
    if (value !== undefined) answers[id] = { value, source: "user" };
  }
  return InitAnswersSchema.parse(answers);
}

function unitAt(units: RenderedUnit[], path: string): RenderedUnit {
  const unit = units.find((candidate) => candidate.path === path);
  if (unit === undefined) throw new Error(`no unit for ${path}`);
  return unit;
}

/** The text of a unit as written to a new file. */
function textOf(unit: RenderedUnit): string {
  return unit.kind === "block" ? unit.newFile : unit.content;
}

function steeringTexts(units: RenderedUnit[]): string[] {
  return units.filter((unit) => unit.path.startsWith(".kiro/steering/")).map(textOf);
}

function lineCount(text: string): number {
  return text.split("\n").length - 1;
}

// A test-only schema for a Kiro hook file (the trigger names are the ten of the Kiro hooks reference).
const TRIGGERS = ["SessionStart", "Stop", "UserPromptSubmit", "PreTaskExec", "PostTaskExec", "PreToolUse", "PostToolUse", "PostFileCreate", "PostFileSave", "PostFileDelete"] as const;
const HookFileSchema = z.object({
  version: z.literal("v1"),
  hooks: z.array(
    z.object({
      name: z.string().min(1),
      trigger: z.enum(TRIGGERS),
      matcher: z.string().optional(),
      description: z.string().optional(),
      action: z.union([z.object({ type: z.literal("command"), command: z.string().min(1) }), z.object({ type: z.literal("agent"), prompt: z.string().min(1) })]),
      timeout: z.number().int().positive().optional(),
    }),
  ).min(1),
});

describe("renderInitFiles: which units", () => {
  it("renders every file for both targets, in a fixed order", () => {
    const units = renderInitFiles(answersOf(FULL), BOTH);
    expect(units.map((unit) => unit.path)).toEqual([
      ".kiro/steering/seance-project.md",
      ".kiro/steering/seance-security.md",
      ".kiro/steering/seance-learning.md",
      ".kiro/hooks/seance-sync.json",
      ".kiro/hooks/seance-dependency-guard.json",
      ".kiro/seance/dependency-guard.mjs",
      ".kiro/agents/seance-tutor.json",
      "AGENTS.md",
      "PROJECT.md",
      "DECISIONS.md",
      ".seance/config.json",
    ]);
  });

  it("gives no AGENTS.md unit for the kiro target only", () => {
    const paths = renderInitFiles(answersOf(FULL), { ...BOTH, targets: ["kiro"] }).map((unit) => unit.path);
    expect(paths).not.toContain("AGENTS.md");
    expect(paths).toContain(".kiro/agents/seance-tutor.json");
    expect(paths).toContain("PROJECT.md");
    expect(paths).toContain("DECISIONS.md");
    expect(paths).toContain(".seance/config.json");
  });

  it("gives no .kiro files for the agents-md target only", () => {
    const paths = renderInitFiles(answersOf(FULL), { ...BOTH, targets: ["agents-md"] }).map((unit) => unit.path);
    expect(paths.filter((path) => path.startsWith(".kiro/"))).toEqual([]);
    expect(paths).toEqual(["AGENTS.md", "PROJECT.md", "DECISIONS.md", ".seance/config.json"]);
  });

  it("marks files, the block, PROJECT.md and the config with the right unit kinds and template ids", () => {
    const units = renderInitFiles(answersOf(FULL), BOTH);
    expect(units.map((unit) => [unit.kind, "template" in unit ? unit.template : "-"])).toEqual([
      ["file", "steering-project"],
      ["file", "steering-security"],
      ["file", "steering-learning"],
      ["file", "hook-sync"],
      ["file", "hook-guard"],
      ["file", "guard-script"],
      ["file", "agent-tutor"],
      ["block", "agents-rules"],
      ["create-only", "-"],
      ["create-only", "-"],
      ["data", "-"],
    ]);
  });
});

describe("renderInitFiles: snapshot", () => {
  it("matches the stored output for a fixed answer set", () => {
    const units = renderInitFiles(answersOf(FULL), BOTH).map((unit) =>
      // The guard script has its own tests; keep it out of the snapshot so the snapshot stays readable.
      unit.path === ".kiro/seance/dependency-guard.mjs" ? { ...unit, content: "[DEPENDENCY_GUARD_SCRIPT]" } : unit,
    );
    expect(units).toMatchSnapshot();
  });

  it("writes the guard script unchanged", () => {
    const unit = unitAt(renderInitFiles(answersOf(FULL), BOTH), ".kiro/seance/dependency-guard.mjs");
    expect(textOf(unit)).toBe(DEPENDENCY_GUARD_SCRIPT);
  });
});

describe("steering files", () => {
  const units = renderInitFiles(answersOf(FULL), BOTH);

  it("start with the always-on front matter", () => {
    for (const text of steeringTexts(units)) expect(text.startsWith("---\ninclusion: always\n---\n# ")).toBe(true);
  });

  it("describe the project in the project file", () => {
    const text = textOf(unitAt(units, ".kiro/steering/seance-project.md"));
    expect(text).toContain("# Project: todo-app");
    expect(text).toContain("- What: A small todo list for students");
    expect(text).toContain("- For: Classmates or a bootcamp cohort");
    expect(text).toContain("- Stack: TypeScript; React; package manager npm; tests: vitest");
    expect(text).toContain("- Out of scope: No user accounts");
    expect(text).toContain("- Extra rules: Use named exports");
    expect(text).toContain("Read PROJECT.md first");
    expect(text).not.toContain("Not decided yet");
  });

  it("leaves out the optional lines that were not answered", () => {
    const text = textOf(unitAt(renderInitFiles(answersOf({ ...FULL, outOfScope: undefined, conventions: undefined }), BOTH), ".kiro/steering/seance-project.md"));
    expect(text).not.toContain("Out of scope");
    expect(text).not.toContain("Extra rules");
  });

  it("lists the undecided items and says to ask the user", () => {
    const answers = answersOf({ projectName: "demo", packageManager: "npm", language: "JavaScript", experience: "beginner" });
    const all = renderInitFiles(answers, BOTH);
    for (const unit of [unitAt(all, ".kiro/steering/seance-project.md"), unitAt(all, "AGENTS.md")]) {
      const text = textOf(unit);
      expect(text).toContain("Not decided yet: description, audience, framework, test runner. Ask the user before work that depends on these.");
      expect(text).toContain("- What: not decided yet");
    }
  });

  it("an undecided answer counts as not decided", () => {
    const answers = InitAnswersSchema.parse({ ...answersOf(FULL), audience: { value: "", source: "undecided" } });
    const text = textOf(unitAt(renderInitFiles(answers, BOTH), ".kiro/steering/seance-project.md"));
    expect(text).toContain("- For: not decided yet");
    expect(text).toContain("Not decided yet: audience.");
  });

  it("puts the security rules in the security file", () => {
    const text = textOf(unitAt(units, ".kiro/steering/seance-security.md"));
    for (const phrase of [
      "Ask before adding any dependency",
      "Pin exact versions",
      "commit the lockfile",
      "run `npm audit`",
      "published in the last 7 days",
      "zod",
      "cap its size",
      "Never put secrets in code, logs or commits",
      "Never add `.kiro/` to `.gitignore`",
      "dependency guard blocks a command, ask the user",
    ]) {
      expect(text, phrase).toContain(phrase);
    }
  });

  it("gives each package manager its own pin and audit commands, and npm when it is undecided", () => {
    const expected: Record<string, { pin: string; audit: string }> = {
      npm: { pin: "npm install --save-exact <pkg>", audit: "npm audit" },
      pnpm: { pin: "pnpm add --save-exact <pkg>", audit: "pnpm audit" },
      yarn: { pin: "yarn add --exact <pkg>", audit: "yarn npm audit" },
      bun: { pin: "bun add --exact <pkg>", audit: "bun audit" },
    };
    for (const [manager, commands] of Object.entries(expected)) {
      const text = textOf(unitAt(renderInitFiles(answersOf({ ...FULL, packageManager: manager }), BOTH), ".kiro/steering/seance-security.md"));
      expect(text, manager).toContain(`\`${commands.pin}\``);
      expect(text, manager).toContain(`\`${commands.audit}\``);
      for (const [other, otherCommands] of Object.entries(expected)) {
        if (other !== manager && otherCommands.pin !== commands.pin) expect(text, `${manager} vs ${other}`).not.toContain(otherCommands.pin);
      }
    }
    const undecided = textOf(unitAt(renderInitFiles(answersOf({ projectName: "x" }), BOTH), ".kiro/steering/seance-security.md"));
    expect(undecided).toContain("`npm install --save-exact <pkg>`");
  });

  it("words the learning file for each experience level", () => {
    const learning = (experience: string) => textOf(unitAt(renderInitFiles(answersOf({ ...FULL, experience }), BOTH), ".kiro/steering/seance-learning.md"));
    expect(learning("beginner")).toContain("# Working with a beginner developer (written by Seance)");
    expect(learning("beginner")).toContain("Define each new term the first time you use it.");
    expect(learning("beginner")).toContain("Explain every change in plain words");
    expect(learning("intermediate")).toContain("# Working with an intermediate developer");
    expect(learning("intermediate")).toContain("Explain every change in plain words");
    expect(learning("intermediate")).not.toContain("Define each new term");
    expect(learning("experienced")).toContain("Explain only non-obvious choices.");
    expect(learning("experienced")).not.toContain("Explain every change");
    expect(learning("experienced")).not.toContain("Define each new term");
    for (const level of ["beginner", "intermediate", "experienced"]) {
      expect(learning(level)).toContain("Ask clarifying questions until the information the task needs is complete. State your assumptions.");
      expect(learning(level)).toContain("`seance quiz`");
    }
  });
});

describe("hook files and the tutor agent (E8)", () => {
  const units = renderInitFiles(answersOf(FULL), BOTH);
  const json = (path: string): unknown => JSON.parse(textOf(unitAt(units, path)));

  it("writes the sync hook as a v1 PostTaskExec command hook with timeout 120", () => {
    const file = HookFileSchema.parse(json(".kiro/hooks/seance-sync.json"));
    expect(file.hooks).toHaveLength(1);
    expect(file.hooks[0]).toMatchObject({ trigger: "PostTaskExec", action: { type: "command", command: "npx --no-install seance sync" }, timeout: 120 });
  });

  it("writes the guard hook as a v1 PreToolUse shell hook with timeout 10", () => {
    const file = HookFileSchema.parse(json(".kiro/hooks/seance-dependency-guard.json"));
    expect(file.hooks[0]).toMatchObject({ trigger: "PreToolUse", matcher: "shell", action: { type: "command", command: "node .kiro/seance/dependency-guard.mjs" }, timeout: 10 });
  });

  it("writes the tutor agent without a model, read-only, with the five tool names in the prompt", () => {
    const agent = json(".kiro/agents/seance-tutor.json") as Record<string, unknown>;
    expect(agent["name"]).toBe("seance-tutor");
    expect(agent).not.toHaveProperty("model");
    expect(agent["tools"]).toEqual(["read", "@seance", "@power-seance-seance"]);
    expect(agent["includePowers"]).toBe(true);
    expect(agent["includeMcpJson"]).toBe(true);
    expect(agent["resources"]).toEqual(["file://PROJECT.md"]);
    expect(agent["permissions"]).toEqual({ rules: [{ capability: "fs_write", match: ["**"], effect: "deny" }] });
    expect(typeof agent["welcomeMessage"]).toBe("string");
    const prompt = agent["prompt"] as string;
    for (const text of ["get_project_context", "get_due_reviews", "get_decisions", "start_quiz", "submit_answer", "todo-app", "a beginner developer", "seance quiz", "seance review", "PROJECT.md", "one question at a time"]) {
      expect(prompt, text).toContain(text);
    }
  });

  it("names only real MCP tools in the prompt, and all five of them", () => {
    const agent = json(".kiro/agents/seance-tutor.json") as Record<string, unknown>;
    const named = new Set((agent["prompt"] as string).match(/\b(?:get|start|submit)_[a-z_]+\b/g) ?? []);
    expect([...named].sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });
  it("tells the tutor the quiz flow: ask one question at a time, send the number as shown, reveal nothing early", () => {
    const agent = json(".kiro/agents/seance-tutor.json") as Record<string, unknown>;
    const prompt = agent["prompt"] as string;
    for (const text of ["call start_quiz", "choiceNumber", "choiceText", "numbered from 1", "never subtract 1", "never reveal one before submit_answer returns it", "report the score", "seance review"]) {
      expect(prompt.toLowerCase(), text).toContain(text.toLowerCase());
    }
  });
  // Changed Dec 2 after manual test: the agent used to send the number the user saw as a 0-based `choiceIndex`.
  it("does not tell the tutor to count from 0 or to send choiceIndex", () => {
    const prompt = (json(".kiro/agents/seance-tutor.json") as Record<string, unknown>)["prompt"] as string;
    expect(prompt).not.toMatch(/choiceIndex|from 0|0-based/i);
  });
  it("tells the user in the description to pick the agent in the selector", () => {
    const description = (json(".kiro/agents/seance-tutor.json") as Record<string, unknown>)["description"] as string;
    expect(description).toContain("agent selector");
    expect(description).toContain("sub-agent");
  });
  it("keeps a hostile project name inside the JSON string", () => {
    const hostile = cleanAnswerText('x", "model": "evil', 80);
    const agent = JSON.parse(textOf(unitAt(renderInitFiles(answersOf({ ...FULL, projectName: hostile }), BOTH), ".kiro/agents/seance-tutor.json"))) as Record<string, unknown>;
    expect(agent).not.toHaveProperty("model");
    expect(agent["prompt"]).toContain(hostile);
  });
});

describe("AGENTS.md block and PROJECT.md", () => {
  const units = renderInitFiles(answersOf(FULL), BOTH);

  it("builds the new AGENTS.md as a heading and the block between the rules markers", () => {
    const unit = unitAt(units, "AGENTS.md");
    if (unit.kind !== "block") throw new Error("expected a block");
    expect(unit.newFile).toBe(`# AGENTS.md\n\n${RULES_START}\n${unit.body}${RULES_END}\n`);
    expect(unit.body.startsWith("## Rules for AI agents (written by Seance)\n")).toBe(true);
    expect(unit.body.endsWith("\n")).toBe(true);
    const found = findBlock(unit.newFile, RULES_START, RULES_END);
    expect(found.state === "ok" && found.body).toBe(`\n${unit.body}`);
  });

  it("holds the project, security and learning rules in that order", () => {
    const unit = unitAt(units, "AGENTS.md");
    if (unit.kind !== "block") throw new Error("expected a block");
    const at = (text: string) => unit.body.indexOf(text);
    expect(at("### Project: todo-app")).toBeGreaterThan(0);
    expect(at("### Security rules")).toBeGreaterThan(at("### Project: todo-app"));
    expect(at("### Working with a beginner developer")).toBeGreaterThan(at("### Security rules"));
    expect(unit.body).toContain("Never add `.kiro/` to `.gitignore`.");
  });

  it("builds PROJECT.md with the project name, the answers and one auto section", () => {
    const unit = unitAt(units, "PROJECT.md");
    if (unit.kind !== "create-only" || unit.path !== "PROJECT.md") throw new Error("expected the PROJECT.md create-only unit");
    expect(unit.content.startsWith("# PROJECT.md: todo-app\n")).toBe(true);
    expect(unit.content).toContain("- A small todo list for students");
    expect(unit.content).toContain("- TypeScript; React; package manager npm; tests: vitest");
    expect(unit.content).toContain(`${AUTO_START}\n${unit.autoBody}${AUTO_END}\n`);
    expect(unit.content.endsWith(`${AUTO_END}\n`)).toBe(true);
  });
});

describe("config content", () => {
  const configText = (units: RenderedUnit[]) => textOf(unitAt(units, ".seance/config.json"));

  it("writes the answers, targets, gate, an empty allow list and the version, in that order", () => {
    const answers = answersOf(FULL);
    const text = configText(renderInitFiles(answers, { ...BOTH, gateMode: "soft" }));
    expect(text.endsWith("}\n")).toBe(true);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(["schemaVersion", "answers", "targets", "gate", "dependencyGuard", "createdWith"]);
    expect(parsed).toEqual({
      schemaVersion: 1,
      answers,
      targets: ["kiro", "agents-md"],
      gate: { mode: "soft", passMark: 0.7 },
      dependencyGuard: { allow: [] },
      createdWith: "0.0.0-test",
    });
    expect(text).toBe(JSON.stringify(parsed, null, 2) + "\n");
  });

  it("keeps a stored pass mark, allow list, creator version and unknown keys, and takes the new gate mode", () => {
    const stored = {
      schemaVersion: 1,
      note: "mine",
      answers: {},
      targets: ["kiro"],
      gate: { mode: "off", passMark: 0.9, extra: true },
      dependencyGuard: { allow: ["zod"], why: "approved" },
      createdWith: "0.0.1",
    } as SeanceConfig;
    const parsed = JSON.parse(configText(renderInitFiles(answersOf(FULL), { ...BOTH, gateMode: "strict", version: "0.0.9" }, stored))) as Record<string, unknown>;
    expect(parsed["gate"]).toEqual({ mode: "strict", passMark: 0.9, extra: true });
    expect(parsed["dependencyGuard"]).toEqual({ allow: ["zod"], why: "approved" });
    expect(parsed["createdWith"]).toBe("0.0.1");
    expect(parsed["note"]).toBe("mine");
    expect(parsed["targets"]).toEqual(["kiro", "agents-md"]);
    expect(Object.keys(parsed).slice(0, 6)).toEqual(["schemaVersion", "answers", "targets", "gate", "dependencyGuard", "createdWith"]);
  });
});

describe("P3: shape, size and determinism", () => {
  it("renders the same units for the same input, with paths that match the targets", () => {
    fc.assert(
      fc.property(arbAnswers, arbSettings, (answers, settings) => {
        const first = renderInitFiles(answers, settings);
        expect(renderInitFiles(structuredClone(answers), structuredClone(settings))).toEqual(first);
        const expected = [
          ...(settings.targets.includes("kiro")
            ? [
                ".kiro/steering/seance-project.md",
                ".kiro/steering/seance-security.md",
                ".kiro/steering/seance-learning.md",
                ".kiro/hooks/seance-sync.json",
                ".kiro/hooks/seance-dependency-guard.json",
                ".kiro/seance/dependency-guard.mjs",
                ".kiro/agents/seance-tutor.json",
              ]
            : []),
          ...(settings.targets.includes("agents-md") ? ["AGENTS.md"] : []),
          "PROJECT.md",
          "DECISIONS.md",
          ".seance/config.json",
        ];
        expect(first.map((unit) => unit.path)).toEqual(expected);
      }),
    );
  });

  it("uses only line feeds, ends every text with one, and writes JSON that parses", () => {
    fc.assert(
      fc.property(arbAnswers, arbSettings, (answers, settings) => {
        for (const unit of renderInitFiles(answers, settings)) {
          const texts = unit.kind === "block" ? [unit.newFile, unit.body] : [unit.content];
          for (const text of texts) {
            expect(text.includes("\r"), unit.path).toBe(false);
            expect(text.endsWith("\n"), unit.path).toBe(true);
          }
          if (unit.path.endsWith(".json")) expect(() => JSON.parse(textOf(unit)), unit.path).not.toThrow();
        }
      }),
    );
  });

  it("keeps the steering files at 60 lines together and the block body at 50", () => {
    fc.assert(
      fc.property(arbAnswers, arbSettings, (answers, settings) => {
        const units = renderInitFiles(answers, settings);
        const steering = steeringTexts(units).reduce((total, text) => total + lineCount(text), 0);
        expect(steering).toBeLessThanOrEqual(60);
        const block = units.find((unit) => unit.kind === "block");
        if (block?.kind === "block") expect(lineCount(block.body)).toBeLessThanOrEqual(50);
      }),
    );
  });

  it("stays inside the limits for the longest valid answers", () => {
    const longest = answersOf({
      projectName: "p".repeat(80),
      description: "d".repeat(200),
      audience: "a".repeat(120),
      language: "TypeScript",
      framework: "f".repeat(60),
      packageManager: "pnpm",
      testRunner: "node:test",
      experience: "experienced",
      outOfScope: "o".repeat(200),
      conventions: "c".repeat(200),
    });
    const units = renderInitFiles(longest, BOTH);
    expect(steeringTexts(units).reduce((total, text) => total + lineCount(text), 0)).toBeLessThanOrEqual(60);
    const block = units.find((unit) => unit.kind === "block");
    expect(block?.kind === "block" && lineCount(block.body)).toBeLessThanOrEqual(50);
  });
});

describe("P4: one marker pair, no headings or front matter from answers", () => {
  // Text that tries to break out: headings, front matter, markers, line breaks. It goes through the same cleaning as the CLI.
  const hostile = fc
    .constantFrom("# Heading", "---", "inclusion: never", "<!-- seance:auto:start -->", "<!-- seance:rules:end -->", "a\n# b", "a\n---\nb", "--> <!--", "## x\r\n### y", "seance:rules:start")
    .map((text) => cleanAnswerText(text, 60) || "x");
  const arbHostileAnswers = fc.tuple(hostile, hostile, hostile, hostile).map(([name, description, audience, other]) =>
    answersOf({ ...FULL, projectName: name, description, audience, framework: other, outOfScope: other, conventions: name }),
  );

  const count = (text: string, part: string) => text.split(part).length - 1;
  const hashLines = (text: string) => text.split("\n").filter((line) => line.startsWith("#")).length;

  function check(answers: InitAnswers, settings: InitSettings): void {
    for (const unit of renderInitFiles(answers, settings)) {
      if (unit.path === "PROJECT.md" && unit.kind === "create-only") {
        expect(count(unit.content, AUTO_START)).toBe(1);
        expect(count(unit.content, AUTO_END)).toBe(1);
        expect(unit.content.indexOf(AUTO_START)).toBeLessThan(unit.content.indexOf(AUTO_END));
        expect(count(unit.content, RULES_START) + count(unit.content, RULES_END)).toBe(0);
        expect(hashLines(unit.content)).toBe(6); // the title and five section headings of the template
        expect(unit.content.split("\n").filter((line) => line.startsWith("---"))).toEqual([]);
      }
      if (unit.kind === "block") {
        expect(count(unit.newFile, RULES_START)).toBe(1);
        expect(count(unit.newFile, RULES_END)).toBe(1);
        expect(findBlock(unit.newFile, RULES_START, RULES_END).state).toBe("ok");
        expect(count(unit.newFile, AUTO_START) + count(unit.newFile, AUTO_END)).toBe(0);
        expect(hashLines(unit.newFile)).toBe(5); // the title, the block heading and three section headings
        expect(unit.newFile.split("\n").filter((line) => line.startsWith("---"))).toEqual([]);
      }
      if (unit.path.startsWith(".kiro/steering/") && unit.kind === "file") {
        const lines = unit.content.split("\n");
        expect(lines.slice(0, 3)).toEqual(["---", "inclusion: always", "---"]);
        expect(lines.filter((line) => line.startsWith("---"))).toHaveLength(2);
        expect(lines.filter((line) => line.startsWith("inclusion:"))).toHaveLength(1);
        expect(hashLines(unit.content)).toBe(1);
        expect(lines[3]?.startsWith("# ")).toBe(true);
      }
    }
  }

  it("holds for random answers", () => {
    fc.assert(fc.property(arbAnswers, arbSettings, (answers, settings) => check(answers, settings)));
  });

  it("holds for answers that try to add markers, headings and front matter", () => {
    fc.assert(fc.property(arbHostileAnswers, arbSettings, (answers, settings) => check(answers, settings)));
  });
});
describe("decision log: DECISIONS.md and the steering bullet (Task 13)", () => {
  const RULE = "- After every task, add an entry at the end of DECISIONS.md in the format shown at the top of that file:";
  it("DL4: the template parses to no entry and holds the format explanation and one example comment", () => {
    expect(parseDecisionLog(DECISIONS_TEMPLATE).total).toBe(0);
    expect(DECISIONS_TEMPLATE.startsWith("# DECISIONS.md\n")).toBe(true);
    expect(DECISIONS_TEMPLATE.endsWith("-->\n")).toBe(true);
    expect(DECISIONS_TEMPLATE.split("<!--")).toHaveLength(2);
    for (const label of ["- Built:", "- Stuck:", "- Options:", "- Chose:", "- Why:", "- Open questions:"]) expect(DECISIONS_TEMPLATE).toContain(label);
  });
  it("renders DECISIONS.md as a create-only unit with exactly the template, whatever the targets", () => {
    for (const targets of [["kiro"], ["agents-md"], ["kiro", "agents-md"]] as const) {
      const unit = unitAt(renderInitFiles(answersOf(FULL), { ...BOTH, targets: [...targets] }), "DECISIONS.md");
      expect(unit).toEqual({ kind: "create-only", path: "DECISIONS.md", content: DECISIONS_TEMPLATE });
    }
  });
  it("the template has no answer text: it is the same for different projects", () => {
    const other = renderInitFiles(answersOf({ ...FULL, projectName: "other-app", description: "Something else" }), BOTH);
    expect(unitAt(other, "DECISIONS.md")).toEqual(unitAt(renderInitFiles(answersOf(FULL), BOTH), "DECISIONS.md"));
    expect(DECISIONS_TEMPLATE).not.toContain("todo-app");
  });
  it("adds the rule right after the PROJECT.md rule, in the steering file and in the AGENTS.md block", () => {
    const units = renderInitFiles(answersOf(FULL), BOTH);
    const steering = textOf(unitAt(units, ".kiro/steering/seance-project.md")).split("\n");
    const block = unitAt(units, "AGENTS.md");
    if (block.kind !== "block") throw new Error("expected a block");
    for (const lines of [steering, block.body.split("\n")]) {
      const at = lines.findIndex((line) => line.startsWith("- Read PROJECT.md first"));
      expect(at).toBeGreaterThan(0);
      expect(lines[at + 1]?.startsWith(RULE)).toBe(true);
    }
  });
  it("keeps the rule when answers are undecided, and the steering and block limits hold (P3)", () => {
    const units = renderInitFiles(answersOf({ projectName: "demo" }), BOTH);
    expect(textOf(unitAt(units, ".kiro/steering/seance-project.md"))).toContain("add an entry at the end of DECISIONS.md");
    expect(steeringTexts(units).reduce((total, text) => total + lineCount(text), 0)).toBeLessThanOrEqual(60);
  });
});
