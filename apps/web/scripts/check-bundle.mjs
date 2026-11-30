// Bundle check: fails when a built JS file contains the Babel parser's error text, which means the browser bundle pulled in Babel.
// Prints the number and total size of the JS files. Run by `npm run build` after `vite build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "assets");
const BABEL_MARKER = "This experimental syntax requires enabling";

let names;
try {
  names = readdirSync(assetsDir).filter((name) => name.endsWith(".js"));
} catch {
  console.error(`web bundle check: ${assetsDir} not found. Run "vite build" first.`);
  process.exit(1);
}
if (names.length === 0) {
  console.error("web bundle check: no JS files in dist/assets.");
  process.exit(1);
}

let totalBytes = 0;
for (const name of names) {
  const file = join(assetsDir, name);
  totalBytes += statSync(file).size;
  if (readFileSync(file, "utf8").includes(BABEL_MARKER)) {
    console.error(`web bundle check: ${name} contains the Babel parser. Keep @seance/core imports Babel-free (see packages/core/src/browser-safe.test.ts).`);
    process.exit(1);
  }
}
console.log(`web bundle: ${names.length} JS files, ${Math.round(totalBytes / 1024)} KB`);
