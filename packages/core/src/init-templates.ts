// Renders every file `seance init` writes (steering, hooks, guard script, tutor agent, AGENTS.md block,
// PROJECT.md, config) from the checked answers. Pure: same input, same output; the CLI does the writing.
import { DEFAULT_PASS_MARK } from "./gate.js";
import { DEPENDENCY_GUARD_SCRIPT } from "./dependency-guard.js";
import { evaluateChecklist, type ChecklistId, type InitAnswers } from "./init-checklist.js";
import { AUTO_END, AUTO_START, RULES_END, RULES_START } from "./markers.js";
import type { InitSettings, SeanceConfig } from "./seance-config.js";

/** One thing `init` may write. The kind tells `planInit` how to treat an existing file at that path. */
export type RenderedUnit =
  | { kind: "file"; path: string; template: string; content: string } // tracked in the manifest (req 5)
  | { kind: "block"; path: "AGENTS.md"; template: "agents-rules"; body: string; newFile: string } // newFile = AGENTS.md when it is missing
  | { kind: "create-only"; path: "PROJECT.md"; content: string; autoBody: string } // autoBody = what is appended with the markers
  | { kind: "create-only"; path: "DECISIONS.md"; content: string } // created when missing, never written again
  | { kind: "data"; path: ".seance/config.json"; content: string };

const NOT_DECIDED = "not decided yet";
// The rule that tells an agent to keep the decision log (Task 13). It sits right after the PROJECT.md rule.
const DECISIONS_RULE =
  "- After every task, add an entry at the end of DECISIONS.md in the format shown at the top of that file: the task, what you built and how, where you got stuck, the options you considered, what you chose and why, and open questions for the user.";
/** The DECISIONS.md `seance init` creates: a heading, the entry format and one example in a comment. It has no entry and no answer text. */
export const DECISIONS_TEMPLATE = [
  "# DECISIONS.md",
  "Decision log. After every task the AI agent adds one entry at the end of this file. Seance reads it: `seance sync` warns when a task added none, and `seance quiz` can ask about the latest one.",
  "Format of an entry: a heading `## YYYY-MM-DD Task <id>: <title>`, then these six bullets in this order (write `none` when there is nothing to say): `- Built:` what was built and how; `- Stuck:` where it got stuck; `- Options:` the options considered; `- Chose:` what was chosen; `- Why:` why; `- Open questions:` questions for the user.",
  "<!--",
  "## YYYY-MM-DD Task <id>: <short title>",
  "- Built: <what was built and how>",
  "- Stuck: <where it got stuck, or none>",
  "- Options: <option A; option B>",
  "- Chose: <the option taken>",
  "- Why: <the reason>",
  "- Open questions: <questions for the user, or none>",
  "-->",
  "",
].join("\n");

// Words for the "Not decided yet: ..." line.
const LABELS: Record<ChecklistId, string> = {
  projectName: "project name",
  description: "description",
  audience: "audience",
  language: "language",
  framework: "framework",
  packageManager: "package manager",
  testRunner: "test runner",
  experience: "experience",
  outOfScope: "out of scope",
  conventions: "extra rules",
};

// The commands to add an exact version and to audit, per package manager. An undecided manager means npm.
const PACKAGE_COMMANDS: Record<string, { pin: string; audit: string }> = {
  npm: { pin: "npm install --save-exact <pkg>", audit: "npm audit" },
  pnpm: { pin: "pnpm add --save-exact <pkg>", audit: "pnpm audit" },
  yarn: { pin: "yarn add --exact <pkg>", audit: "yarn npm audit" },
  bun: { pin: "bun add --exact <pkg>", audit: "bun audit" },
};

/** The answered value of an item, or undefined when it is missing or undecided. */
function answered(answers: InitAnswers, id: ChecklistId): string | undefined {
  const answer = answers[id];
  return answer === undefined || answer.source === "undecided" ? undefined : answer.value;
}

/** The answered value, or "not decided yet". */
function shown(answers: InitAnswers, id: ChecklistId): string {
  return answered(answers, id) ?? NOT_DECIDED;
}

/** The stack on one line, for the project steering and PROJECT.md. */
function stackLine(answers: InitAnswers): string {
  return [shown(answers, "language"), shown(answers, "framework"), `package manager ${shown(answers, "packageManager")}`, `tests: ${shown(answers, "testRunner")}`].join("; ");
}

/** "a beginner", "an intermediate", "an experienced". */
function withArticle(experience: string): string {
  return `${/^[aeiou]/.test(experience) ? "an" : "a"} ${experience}`;
}

function toJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

const FRONT_MATTER = ["---", "inclusion: always", "---"];

/** A steering file: front matter, a heading, a blank line, then the lines. */
function steeringFile(heading: string, lines: string[]): string {
  return [...FRONT_MATTER, `# ${heading}`, "", ...lines, ""].join("\n");
}

interface Section {
  heading: string;
  lines: string[];
}

function projectSection(answers: InitAnswers): Section {
  const lines = [
    `- What: ${shown(answers, "description")}`,
    `- For: ${shown(answers, "audience")}`,
    `- Stack: ${stackLine(answers)}`,
  ];
  const outOfScope = answered(answers, "outOfScope");
  if (outOfScope !== undefined) lines.push(`- Out of scope: ${outOfScope}`);
  const conventions = answered(answers, "conventions");
  if (conventions !== undefined) lines.push(`- Extra rules: ${conventions}`);
  lines.push("- Read PROJECT.md first instead of scanning the repo, and update it after each task.");
  lines.push(DECISIONS_RULE);
  const undecided = evaluateChecklist(answers).undecided.map((id) => LABELS[id]);
  if (undecided.length > 0) {
    lines.push(`- Not decided yet: ${undecided.join(", ")}. Ask the user before work that depends on these.`);
  }
  return { heading: `Project: ${shown(answers, "projectName")}`, lines };
}

function securitySection(answers: InitAnswers): Section {
  const manager = answered(answers, "packageManager") ?? "npm";
  const commands = PACKAGE_COMMANDS[manager] ?? PACKAGE_COMMANDS["npm"]!;
  return {
    heading: "Security rules (written by Seance)",
    lines: [
      `- Ask before adding any dependency. Pin exact versions (\`${commands.pin}\`) and commit the lockfile.`,
      `- After dependency changes, run \`${commands.audit}\`.`,
      "- Avoid package versions published in the last 7 days.",
      "- Validate all AI output and external input with zod, and cap its size.",
      "- Never put secrets in code, logs or commits.",
      "- Never add `.kiro/` to `.gitignore`.",
      "- When the Seance dependency guard blocks a command, ask the user. Do not retry it another way and do not edit the allow list yourself.",
    ],
  };
}

function learningSection(answers: InitAnswers): Section {
  // An experience that is not answered gets the beginner wording: it only adds explanations.
  const experience = answered(answers, "experience") ?? "beginner";
  const lines = ["- Ask clarifying questions until the information the task needs is complete. State your assumptions."];
  if (experience === "experienced") lines.push("- Explain only non-obvious choices.");
  else lines.push("- Explain every change in plain words: what it does, why, and which concept it uses.");
  if (experience === "beginner") lines.push("- Define each new term the first time you use it.");
  lines.push("- Prefer simple code the user can read. No unrequested refactors.");
  lines.push("- After each task, suggest running `seance quiz`.");
  return { heading: `Working with ${withArticle(experience)} developer (written by Seance)`, lines };
}

function agentsBlock(sections: Section[]): string {
  const lines = ["## Rules for AI agents (written by Seance)"];
  for (const section of sections) lines.push("", `### ${section.heading}`, ...section.lines);
  return lines.join("\n") + "\n";
}

function projectMd(answers: InitAnswers, autoBody: string): string {
  return [
    `# PROJECT.md: ${shown(answers, "projectName")}`,
    "",
    "> Agents: read this file first instead of scanning the repo. Humans: this is the one-page state of the project.",
    "> The section between the `seance:auto` markers is rewritten by `seance sync`. Edit everything else freely.",
    "",
    "## What it is",
    `- ${shown(answers, "description")}`,
    "",
    "## Who it is for",
    `- ${shown(answers, "audience")}`,
    "",
    "## Tech stack",
    `- ${stackLine(answers)}`,
    "",
    "## Tasks",
    "| # | Task | Status |",
    "|---|---|---|",
    "",
    "## Key decisions",
    "- (add decisions here)",
    "",
    AUTO_START,
    autoBody + AUTO_END,
    "",
  ].join("\n");
}

function hookFiles(): { sync: string; guard: string } {
  return {
    sync: toJson({
      version: "v1",
      hooks: [
        {
          name: "Seance sync",
          trigger: "PostTaskExec",
          description: "Updates the auto section of PROJECT.md and saves a quiz on the change after each spec task.",
          action: { type: "command", command: "npx --no-install seance sync" },
          timeout: 120,
        },
      ],
    }),
    guard: toJson({
      version: "v1",
      hooks: [
        {
          name: "Seance dependency guard",
          trigger: "PreToolUse",
          matcher: "shell",
          description: "Blocks shell commands that add packages until the user approves them.",
          action: { type: "command", command: "node .kiro/seance/dependency-guard.mjs" },
          timeout: 10,
        },
      ],
    }),
  };
}

function tutorAgent(answers: InitAnswers): string {
  const experience = answered(answers, "experience") ?? "beginner";
  const prompt = [
    `You are Seance Tutor, a tutor for ${withArticle(experience)} developer on the project "${shown(answers, "projectName")}". You never write or change code. Your job is to check that the developer understands what the AI just built.`,
    "Tools from the Seance MCP server: get_project_context gives the project summary and the latest change; get_due_reviews lists concepts the developer missed before; get_decisions gives the latest entries of DECISIONS.md; start_quiz makes a quiz on the latest change and gives the first question; submit_answer checks one answer.",
    "To quiz the developer: call start_quiz, then ask one question at a time and wait for the answer. Show each choice with the number the tool gives it (choices is a list of { number, text }, numbered from 1). Pass the developer's answer to submit_answer as choiceNumber (the number the developer picked, exactly as shown; never subtract 1) or choiceText (the exact choice text) for a choice question, and as text for an explain question. Never guess an answer and never reveal one before submit_answer returns it. At the end, report the score. If get_due_reviews lists cards, tell the developer to run `seance review` in a terminal.",
    "If these tools are not available, read PROJECT.md and the files the user names, and ask the questions yourself. Tell the user they can also run `seance quiz` and `seance review` in a terminal.",
    "Ask one question at a time and wait for the answer. Let the user try before you explain the answer.",
  ].join("\n");
  return toJson({
    name: "seance-tutor",
    description: "Quizzes you on the code the AI just built. Asks questions and never writes code. Pick it in the agent selector before asking for a quiz: as a sub-agent it cannot continue a conversation.",
    prompt,
    tools: ["read", "@seance", "@power-seance-seance"], // the second one is the server name when Seance is installed as a Kiro power
    includeMcpJson: true,
    includePowers: true,
    resources: ["file://PROJECT.md"],
    permissions: { rules: [{ capability: "fs_write", match: ["**"], effect: "deny" }] },
    welcomeMessage: "Seance tutor. Ask me to quiz you on the latest change.",
  });
}

/** `.seance/config.json`: this run's answers and settings on top of what was stored; keys we do not know stay. */
function configJson(answers: InitAnswers, settings: InitSettings, stored: SeanceConfig | undefined): string {
  const known: Record<string, unknown> = {
    schemaVersion: 1,
    answers,
    targets: settings.targets,
    gate: { ...stored?.gate, mode: settings.gateMode, passMark: stored?.gate.passMark ?? DEFAULT_PASS_MARK },
    dependencyGuard: { ...stored?.dependencyGuard, allow: stored?.dependencyGuard.allow ?? [] },
    createdWith: stored?.createdWith ?? settings.version,
  };
  const extras = Object.entries(stored ?? {}).filter(([key]) => !Object.hasOwn(known, key));
  return toJson(Object.fromEntries([...Object.entries(known), ...extras]));
}

/**
 * Renders everything `init` writes for these answers. Answers must already pass `InitAnswersSchema`.
 * Text answers reach Markdown only after the CLI cleaned them and always after a fixed prefix on the same line,
 * and reach JSON only through `JSON.stringify`, so an answer cannot add a marker, a front-matter line or a heading.
 */
export function renderInitFiles(answers: InitAnswers, settings: InitSettings, config?: SeanceConfig): RenderedUnit[] {
  const units: RenderedUnit[] = [];
  const project = projectSection(answers);
  const security = securitySection(answers);
  const learning = learningSection(answers);

  if (settings.targets.includes("kiro")) {
    const file = (path: string, template: string, content: string): void => {
      units.push({ kind: "file", path, template, content });
    };
    const hooks = hookFiles();
    file(".kiro/steering/seance-project.md", "steering-project", steeringFile(project.heading, project.lines));
    file(".kiro/steering/seance-security.md", "steering-security", steeringFile(security.heading, security.lines));
    file(".kiro/steering/seance-learning.md", "steering-learning", steeringFile(learning.heading, learning.lines));
    file(".kiro/hooks/seance-sync.json", "hook-sync", hooks.sync);
    file(".kiro/hooks/seance-dependency-guard.json", "hook-guard", hooks.guard);
    file(".kiro/seance/dependency-guard.mjs", "guard-script", DEPENDENCY_GUARD_SCRIPT);
    file(".kiro/agents/seance-tutor.json", "agent-tutor", tutorAgent(answers));
  }

  if (settings.targets.includes("agents-md")) {
    const body = agentsBlock([project, security, learning]);
    units.push({
      kind: "block",
      path: "AGENTS.md",
      template: "agents-rules",
      body,
      newFile: `# AGENTS.md\n\n${RULES_START}\n${body}${RULES_END}\n`,
    });
  }

  const autoBody = "_Filled by `seance sync` after each Kiro task._\n";
  units.push({ kind: "create-only", path: "PROJECT.md", content: projectMd(answers, autoBody), autoBody });
  units.push({ kind: "create-only", path: "DECISIONS.md", content: DECISIONS_TEMPLATE });
  units.push({ kind: "data", path: ".seance/config.json", content: configJson(answers, settings, config) });
  return units;
}
