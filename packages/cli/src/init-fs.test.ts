// Tests for the file helpers of `seance init`: strict UTF-8 reads, symlinked parents, and the checks inside writeAtomic.
// They use real temporary folders; a test that needs a symlink or junction is skipped when the OS refuses to make one.
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, type TestContext } from "vitest";
import { REAL_WRITE_OPS, checkParents, errorCode, readExisting, resolveRoot, writeAtomic, type WriteOps } from "./init-fs.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "seance-fs-test-"));
  dirs.push(dir);
  return dir;
}

/** A junction on Windows, a directory symlink elsewhere. Returns false when the OS refuses. */
async function makeLink(target: string, path: string): Promise<boolean> {
  try {
    await symlink(target, path, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

/**
 * Skips the test when this OS refuses to create a link. Call it first, before anything that catches errors:
 * `ctx.skip()` works by throwing, so a skip inside code that is wrapped in `.catch()` would be swallowed.
 */
async function skipUnlessLinksWork(ctx: TestContext): Promise<void> {
  const target = await makeDir();
  const folder = await makeDir();
  if (!(await makeLink(target, join(folder, "probe")))) ctx.skip("the OS refused to create a symlink or junction");
}

/** Makes a link that the probe said is possible; a failure now is a real error, not a skip. */
async function mustMakeLink(target: string, path: string): Promise<void> {
  if (!(await makeLink(target, path))) throw new Error(`could not create a link at ${path}`);
}

describe("readExisting", () => {
  it("reads UTF-8 text, keeps a BOM, and gives undefined for a missing path", async () => {
    const root = await resolveRoot(await makeDir());
    await writeFile(join(root, "a.txt"), "\uFEFFcafé\n");
    expect(await readExisting(root, "a.txt", 1000)).toEqual({ type: "file", content: "\uFEFFcafé\n" });
    expect(await readExisting(root, "missing.txt", 1000)).toBeUndefined();
    expect(await readExisting(root, "no/such/folder/file.txt", 1000)).toBeUndefined();
  });

  it("gives other/not-utf8 for invalid bytes instead of replacing them", async () => {
    const root = await resolveRoot(await makeDir());
    await writeFile(join(root, "latin.txt"), Buffer.from([0x43, 0x61, 0x66, 0xe9]));
    expect(await readExisting(root, "latin.txt", 1000)).toEqual({ type: "other", why: "not-utf8" });
  });

  it("gives other for a folder, and for a file over the limit", async () => {
    const root = await resolveRoot(await makeDir());
    await mkdir(join(root, "folder"));
    await writeFile(join(root, "big.txt"), "x".repeat(50));
    expect(await readExisting(root, "folder", 1000)).toEqual({ type: "other", why: "not-a-file" });
    expect(await readExisting(root, "big.txt", 10)).toEqual({ type: "other", why: "too-large" });
  });

  it("gives other for a path below a regular file", async () => {
    const root = await resolveRoot(await makeDir());
    await writeFile(join(root, "agents"), "a file");
    expect(await readExisting(root, "agents/tutor.json", 1000)).toEqual({ type: "other", why: "unsafe-path" });
  });
});

describe("checkParents and writeAtomic with a symlinked parent", () => {
  it("reports a symlinked parent as unsafe, a missing parent as absent, and real folders as ok", async (ctx) => {
    await skipUnlessLinksWork(ctx);
    const root = await resolveRoot(await makeDir());
    const outside = await makeDir();
    await mkdir(join(root, "real"));
    await mustMakeLink(outside, join(root, "linked"));
    expect(await checkParents(root, "real/x.json")).toBe("ok");
    expect(await checkParents(root, "missing/x.json")).toBe("absent");
    expect(await checkParents(root, "linked/x.json")).toBe("unsafe");
    expect(await checkParents(root, "linked/deeper/x.json")).toBe("unsafe");
    expect(await readExisting(root, "linked/x.json", 1000)).toEqual({ type: "other", why: "unsafe-path" });
  });

  it("writes nothing and throws UNSAFE_PATH when a parent is a symlink", async (ctx) => {
    await skipUnlessLinksWork(ctx);
    const root = await resolveRoot(await makeDir());
    const outside = await makeDir();
    await mustMakeLink(outside, join(root, ".kiro"));
    const error = await writeAtomic(root, ".kiro/x.json", "{}", undefined).catch((caught: unknown) => caught);
    expect(errorCode(error)).toBe("UNSAFE_PATH");
    expect(await readdir(outside)).toEqual([]);
  });

  it("catches a folder that turns into a symlink right after mkdir, before anything is written", async (ctx) => {
    await skipUnlessLinksWork(ctx);
    const root = await resolveRoot(await makeDir());
    const outside = await makeDir();
    const swapAfterMkdir: WriteOps = {
      ...REAL_WRITE_OPS,
      mkdir: async (path) => {
        await REAL_WRITE_OPS.mkdir(path);
        await rm(path, { recursive: true });
        await mustMakeLink(outside, path);
      },
    };
    const error = await writeAtomic(root, ".kiro/x.json", "{}", undefined, swapAfterMkdir).catch((caught: unknown) => caught);
    expect(errorCode(error)).toBe("UNSAFE_PATH");
    expect(await readdir(outside)).toEqual([]);
  });

  it("catches a folder that turns into a symlink after the temporary file is written, and does not rename", async (ctx) => {
    await skipUnlessLinksWork(ctx);
    const root = await resolveRoot(await makeDir());
    const outside = await makeDir();
    const swapAfterWrite: WriteOps = {
      ...REAL_WRITE_OPS,
      writeFile: async (path, content) => {
        await REAL_WRITE_OPS.writeFile(path, content);
        await rm(join(root, ".kiro"), { recursive: true });
        await mustMakeLink(outside, join(root, ".kiro"));
      },
    };
    const error = await writeAtomic(root, ".kiro/x.json", "{}", undefined, swapAfterWrite).catch((caught: unknown) => caught);
    expect(errorCode(error)).toBe("UNSAFE_PATH");
    expect(await readdir(outside)).toEqual([]);
  });
});

describe("writeAtomic", () => {
  it("creates parent folders and writes the file, leaving no temporary file", async () => {
    const root = await resolveRoot(await makeDir());
    expect(await writeAtomic(root, "a/b/c.txt", "hello", undefined)).toBe("written");
    expect(await readFile(join(root, "a/b/c.txt"), "utf8")).toBe("hello");
    expect(await readdir(join(root, "a/b"))).toEqual(["c.txt"]);
  });

  it("removes the temporary file when writeFile fails after creating it", async () => {
    const root = await resolveRoot(await makeDir());
    const failing: WriteOps = {
      ...REAL_WRITE_OPS,
      writeFile: async (path, content) => {
        await REAL_WRITE_OPS.writeFile(path, content);
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    };
    const error = await writeAtomic(root, "a/c.txt", "hello", undefined, failing).catch((caught: unknown) => caught);
    expect(errorCode(error)).toBe("ENOSPC");
    expect(await readdir(join(root, "a"))).toEqual([]);
  });

  it("removes the temporary file when the rename fails", async () => {
    const root = await resolveRoot(await makeDir());
    const failing: WriteOps = { ...REAL_WRITE_OPS, rename: async () => Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" })) };
    const error = await writeAtomic(root, "a/c.txt", "hello", undefined, failing).catch((caught: unknown) => caught);
    expect(errorCode(error)).toBe("EBUSY");
    expect(await readdir(join(root, "a"))).toEqual([]);
  });

  it("returns changed and writes nothing when a file appeared, or the text changed, since the plan", async () => {
    const root = await resolveRoot(await makeDir());
    await writeFile(join(root, "new.txt"), "someone else");
    expect(await writeAtomic(root, "new.txt", "mine", undefined)).toBe("changed");
    expect(await readFile(join(root, "new.txt"), "utf8")).toBe("someone else");
    await writeFile(join(root, "old.txt"), "version 2");
    expect(await writeAtomic(root, "old.txt", "mine", "version 1")).toBe("changed");
    expect(await readFile(join(root, "old.txt"), "utf8")).toBe("version 2");
    expect((await readdir(root)).sort()).toEqual(["new.txt", "old.txt"]);
  });

  it("returns changed when the file was removed since the plan", async () => {
    const root = await resolveRoot(await makeDir());
    expect(await writeAtomic(root, "gone.txt", "mine", "was here")).toBe("changed");
    expect(await readdir(root)).toEqual([]);
  });

  it("replaces the text when it is still what the plan read", async () => {
    const root = await resolveRoot(await makeDir());
    await writeFile(join(root, "old.txt"), "version 1");
    expect(await writeAtomic(root, "old.txt", "version 2", "version 1")).toBe("written");
    expect(await readFile(join(root, "old.txt"), "utf8")).toBe("version 2");
  });
});
