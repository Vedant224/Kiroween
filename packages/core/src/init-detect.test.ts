// Tests for project detection: example cases (E3) and property P11 (never throws, only allowed values).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { detectProject } from "./init-detect.js";
import { CHECKLIST, InitAnswersSchema, type ChecklistId } from "./init-checklist.js";

const json = (value: unknown) => JSON.stringify(value);

describe("detectProject (E3)", () => {
  it("reads name, language, framework, package manager and test runner from a typical project", () => {
    const packageJson = json({
      name: "todo",
      devDependencies: { vitest: "5.1.1", typescript: "7.0.2" },
      dependencies: { react: "19.0.0" },
    });
    expect(detectProject({ folderName: "todo-app", packageJson, rootNames: ["package.json", "package-lock.json", "tsconfig.json"] })).toEqual({
      projectName: "todo",
      language: "TypeScript",
      framework: "React",
      packageManager: "npm",
      testRunner: "vitest",
    });
  });

  it("gives only the folder name for invalid JSON", () => {
    expect(detectProject({ folderName: "demo", packageJson: "{", rootNames: [] })).toEqual({ projectName: "demo" });
  });

  it("gives only the folder name when package.json is an array, null, a number or a string", () => {
    for (const packageJson of ["[]", "null", "42", '"text"', "true"]) {
      expect(detectProject({ folderName: "demo", packageJson, rootNames: [] }), packageJson).toEqual({ projectName: "demo" });
    }
  });

  it("picks pnpm when pnpm-lock.yaml and yarn.lock both exist", () => {
    expect(detectProject({ folderName: "x", rootNames: ["yarn.lock", "pnpm-lock.yaml"] }).packageManager).toBe("pnpm");
  });

  it("follows the lockfile order npm, pnpm, yarn, bun", () => {
    const manager = (...rootNames: string[]) => detectProject({ folderName: "x", rootNames }).packageManager;
    expect(manager("yarn.lock", "package-lock.json")).toBe("npm");
    expect(manager("bun.lockb", "yarn.lock")).toBe("yarn");
    expect(manager("bun.lock")).toBe("bun");
    expect(manager("bun.lockb")).toBe("bun");
    expect(manager("README.md")).toBeUndefined();
  });

  it("calls a package.json without typescript JavaScript, and tsconfig.json alone TypeScript", () => {
    expect(detectProject({ folderName: "demo", packageJson: json({ name: "demo" }), rootNames: ["package-lock.json"] })).toEqual({
      projectName: "demo",
      language: "JavaScript",
      packageManager: "npm",
    });
    expect(detectProject({ folderName: "x", rootNames: ["tsconfig.json"] }).language).toBe("TypeScript");
    expect(detectProject({ folderName: "x", rootNames: [] }).language).toBeUndefined();
  });

  it("takes the first framework in the documented order", () => {
    const framework = (deps: Record<string, string>) => detectProject({ folderName: "x", packageJson: json({ dependencies: deps }), rootNames: [] }).framework;
    expect(framework({ express: "1", react: "1" })).toBe("React");
    expect(framework({ react: "1", next: "1" })).toBe("Next.js");
    expect(framework({ commander: "1" })).toBe("Node.js CLI");
    expect(framework({ lodash: "1" })).toBeUndefined();
  });

  it("takes the test runner in the order vitest, jest, mocha, from dependencies or devDependencies", () => {
    const runner = (deps: object) => detectProject({ folderName: "x", packageJson: json(deps), rootNames: [] }).testRunner;
    expect(runner({ devDependencies: { jest: "1", vitest: "1" } })).toBe("vitest");
    expect(runner({ dependencies: { jest: "1" } })).toBe("jest");
    expect(runner({ devDependencies: { mocha: "1" } })).toBe("mocha");
    expect(runner({ devDependencies: { chai: "1" } })).toBeUndefined();
  });

  it("ignores dependency fields that are not plain objects", () => {
    const packageJson = json({ dependencies: ["react"], devDependencies: "vitest" });
    expect(detectProject({ folderName: "x", packageJson, rootNames: [] })).toEqual({ projectName: "x", language: "JavaScript" });
  });

  it("reads and cleans the description and name, and falls back to the folder name for a non-string name", () => {
    const packageJson = json({ name: "a\nb <!-- c -->", description: "  Does\tthings  " });
    expect(detectProject({ folderName: "x", packageJson, rootNames: [] })).toMatchObject({ projectName: "a b c", description: "Does things" });
    expect(detectProject({ folderName: "fallback", packageJson: json({ name: 7, description: "" }), rootNames: [] })).toEqual({
      projectName: "fallback",
      language: "JavaScript",
    });
  });

  it("cuts a long name to 80 characters and a long description to 200", () => {
    const packageJson = json({ name: "n".repeat(300), description: "d".repeat(300) });
    const detected = detectProject({ folderName: "x", packageJson, rootNames: [] });
    expect(detected.projectName).toHaveLength(80);
    expect(detected.description).toHaveLength(200);
  });

  it("leaves projectName out when the folder name has nothing usable", () => {
    expect(detectProject({ folderName: "", rootNames: [] })).toEqual({});
  });

  it("is not fooled by a package.json key called __proto__", () => {
    const packageJson = '{"dependencies":{"__proto__":"1","react":"1"},"__proto__":{"name":"evil"}}';
    expect(detectProject({ folderName: "x", packageJson, rootNames: [] })).toMatchObject({ projectName: "x", framework: "React" });
  });
});

describe("P11: detectProject", () => {
  // A package.json built from known dependency names (so detection finds things) and random noise around them.
  const depNames = ["next", "react", "vue", "svelte", "express", "fastify", "hono", "commander", "vitest", "jest", "mocha", "typescript", "lodash"];
  const arbDeps = fc.subarray(depNames).map((names) => Object.fromEntries(names.map((name) => [name, "1.0.0"])));
  const arbPackageJson = fc.oneof(
    fc.string(),
    fc.json(),
    fc.record({ name: fc.string(), description: fc.string(), dependencies: arbDeps, devDependencies: arbDeps }).map((pkg) => JSON.stringify(pkg)),
  );
  const arbRootNames = fc.array(fc.oneof(fc.constantFrom("package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "tsconfig.json"), fc.string()), {
    maxLength: 10,
  });
  const arbSnapshot = fc.record({ folderName: fc.string(), packageJson: fc.option(arbPackageJson, { nil: undefined }), rootNames: arbRootNames });

  it("never throws and is deterministic", () => {
    fc.assert(
      fc.property(arbSnapshot, (snapshot) => {
        expect(detectProject(snapshot)).toEqual(detectProject(snapshot));
      }),
    );
  });

  it("returns only values the checklist allows", () => {
    const frameworks = ["Next.js", "React", "Vue", "Svelte", "Express", "Fastify", "Hono", "Node.js CLI"];
    fc.assert(
      fc.property(arbSnapshot, (snapshot) => {
        const detected = detectProject(snapshot);
        for (const [id, value] of Object.entries(detected)) {
          const item = CHECKLIST.find((entry) => entry.id === id);
          expect(item, id).toBeDefined();
          if (item?.kind === "choice") {
            expect(item.choices, id).toContain(value);
            if (id === "framework") expect(frameworks).toContain(value);
          }
        }
      }),
    );
  });

  it("returns values that pass InitAnswersSchema when stored as detected answers", () => {
    fc.assert(
      fc.property(arbSnapshot, (snapshot) => {
        const answers = Object.fromEntries(
          Object.entries(detectProject(snapshot)).map(([id, value]) => [id as ChecklistId, { value, source: "detected" }]),
        );
        expect(InitAnswersSchema.safeParse(answers).success).toBe(true);
      }),
    );
  });

  it("never throws for any string as package.json", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), fc.array(fc.string(), { maxLength: 5 }), (packageJson, rootNames) => {
        expect(() => detectProject({ folderName: "f", packageJson, rootNames })).not.toThrow();
      }),
    );
  });
});
