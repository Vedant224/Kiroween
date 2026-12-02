// Helper for `npm pack` of seance-cli: `copy` puts real copies of @seance/core and @seance/ai into
// packages/cli/node_modules/@seance (npm does not pack workspace symlinks); `clean` removes them again.
import { cp, lstat, mkdir, readdir, rm, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGES = ["core", "ai"];

/** True for a path (relative to a package folder, "/" separators) that belongs in the tarball: package.json, LICENSE, or built files in dist/. */
export function isPackedFile(rel) {
  if (typeof rel !== "string" || rel === "") return false;
  const segments = rel.split("/");
  // Reject absolute paths, "..", drive letters, backslashes, source and test files.
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === ".." || segment === "src" || segment === "test-support") return false;
    if (segment.includes(":") || segment.includes("\\")) return false;
  }
  if (rel.includes(".test.")) return false;
  if (rel === "package.json" || rel === "LICENSE") return true;
  return segments[0] === "dist" && segments.length > 1;
}

/** Lists every file under `dir` as a "/"-separated path relative to `dir`. Symlinks are skipped. */
async function listFiles(dir, prefix = "") {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) found.push(...(await listFiles(join(dir, entry.name), rel)));
    else if (entry.isFile()) found.push(rel);
  }
  return found;
}

/** Removes `path`. A symlink or junction is removed as a link only, never its target. Missing paths are fine. */
async function removePath(path) {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (info.isSymbolicLink()) await unlink(path).catch(() => rm(path, { force: true }));
  else await rm(path, { recursive: true, force: true });
}

/** The folder the copies go into. */
export function bundledFolder(root) {
  return join(root, "packages", "cli", "node_modules", "@seance");
}

/** Removes packages/cli/node_modules/@seance (link-safe), and the node_modules folder if that leaves it empty. */
export async function clean(root) {
  const folder = bundledFolder(root);
  // Remove a link at an inner level first, so rm never walks into a link target.
  for (const name of PACKAGES) await removePath(join(folder, name));
  await removePath(folder);
  const nodeModules = dirname(folder);
  const left = await readdir(nodeModules).catch(() => null);
  if (left !== null && left.length === 0) await rm(nodeModules, { recursive: true, force: true });
}

/** Replaces the old copy (or link) with real copies of core and ai. Throws if dist/index.js is missing afterwards. */
export async function copy(root) {
  await clean(root);
  const folder = bundledFolder(root);
  for (const name of PACKAGES) {
    const source = join(root, "packages", name);
    const target = join(folder, name);
    await mkdir(target, { recursive: true });
    for (const file of ["package.json", ...(await listFiles(join(source, "dist"), "dist"))]) {
      if (!isPackedFile(file)) continue;
      await mkdir(dirname(join(target, file)), { recursive: true });
      await cp(join(source, file), join(target, file));
    }
    await cp(join(root, "LICENSE"), join(target, "LICENSE"));
    const entry = await stat(join(target, "dist", "index.js")).catch(() => null);
    if (entry === null) throw new Error(`packages/${name}/dist/index.js is missing: build ${name} first`);
  }
}

// Run from the command line: `node scripts/pack-bundled.mjs copy|clean`.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const command = process.argv[2];
  if (command !== "copy" && command !== "clean") {
    console.error("usage: node scripts/pack-bundled.mjs copy|clean");
    process.exit(1);
  }
  try {
    await (command === "copy" ? copy(root) : clean(root));
  } catch (error) {
    console.error(`pack-bundled ${command} failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
