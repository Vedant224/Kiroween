// Guesses checklist answers from a project folder: its package.json text and the file names in its root.
// Pure and forgiving: it never throws, and a package.json it cannot read just gives fewer guesses.
import { cleanAnswerText } from "./init-checklist.js";

/** What `init` read from the target folder. `rootNames` are the file and folder names directly in the root. */
export interface FolderSnapshot {
  folderName: string;
  packageJson?: string;
  rootNames: string[];
}

export type Detected = Partial<
  Record<"projectName" | "description" | "language" | "framework" | "packageManager" | "testRunner", string>
>;

// The first dependency found in this order decides the framework.
const FRAMEWORKS: readonly (readonly [dependency: string, name: string])[] = [
  ["next", "Next.js"],
  ["react", "React"],
  ["vue", "Vue"],
  ["svelte", "Svelte"],
  ["express", "Express"],
  ["fastify", "Fastify"],
  ["hono", "Hono"],
  ["commander", "Node.js CLI"],
];

const TEST_RUNNERS = ["vitest", "jest", "mocha"] as const;

// The first lockfile found in this order decides the package manager.
const LOCKFILES: readonly (readonly [file: string, manager: string])[] = [
  ["package-lock.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
];

/** Returns the parsed package.json when it is a JSON object, else undefined (invalid JSON, an array, null, a number...). */
function parsePackageJson(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // not JSON: treated like a missing package.json
  }
  return undefined;
}

/** The names under `dependencies` and `devDependencies`, when those are plain objects. */
function dependencyNames(pkg: Record<string, unknown>): Set<string> {
  const names = new Set<string>();
  for (const key of ["dependencies", "devDependencies"]) {
    const group = pkg[key];
    if (typeof group === "object" && group !== null && !Array.isArray(group)) {
      for (const name of Object.keys(group)) names.add(name);
    }
  }
  return names;
}

/** A cleaned text value, or undefined when nothing is left of it. */
function cleanedText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = cleanAnswerText(value, maxLength);
  return cleaned === "" ? undefined : cleaned;
}

/** Guesses project name, description, language, framework, package manager and test runner. Never throws. */
export function detectProject(snapshot: FolderSnapshot): Detected {
  const detected: Detected = {};
  const pkg = parsePackageJson(snapshot.packageJson);
  const deps = pkg === undefined ? new Set<string>() : dependencyNames(pkg);
  const rootNames = new Set(snapshot.rootNames);

  const projectName = cleanedText(pkg?.name, 80) ?? cleanedText(snapshot.folderName, 80);
  if (projectName !== undefined) detected.projectName = projectName;

  const description = cleanedText(pkg?.description, 200);
  if (description !== undefined) detected.description = description;

  if (rootNames.has("tsconfig.json") || deps.has("typescript")) detected.language = "TypeScript";
  else if (pkg !== undefined) detected.language = "JavaScript";

  const framework = FRAMEWORKS.find(([dependency]) => deps.has(dependency));
  if (framework !== undefined) detected.framework = framework[1];

  const lockfile = LOCKFILES.find(([file]) => rootNames.has(file));
  if (lockfile !== undefined) detected.packageManager = lockfile[1];

  const testRunner = TEST_RUNNERS.find((name) => deps.has(name));
  if (testRunner !== undefined) detected.testRunner = testRunner;

  return detected;
}
