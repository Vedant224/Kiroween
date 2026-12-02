# Design: release prep

## Bundling choice
Chosen: **`bundleDependencies` + `scripts/pack-bundled.mjs`** (no package, no bundler).
- npm puts bundled deps into the tarball and installs them from it, so `import "@seance/core"` in `cli/dist` and `ai/dist` works unchanged; no import rewriting.
- Workspaces hoist core and ai as symlinks in the root `node_modules`, and npm pack does not follow them, so `prepack` (`node ../../scripts/pack-bundled.mjs copy`) copies real folders into `packages/cli/node_modules/@seance/{core,ai}`; `postpack` (`... clean`) removes them. A pack run that crashes leaves the copies: `copy` always cleans first, and the cli tests never read that folder.
- The runtime deps of core and ai are direct deps of the CLI, so npm installs them next to `seance-cli` and Node finds them by walking up from the bundled copies.
- Rejected: `dist/vendor/` + rewritten imports. It needs a per-file relative path rewrite in cli and ai output (string edits on compiled JS, easy to miss a dynamic `import()`), and a stale vendor copy can hide a core change in local runs.

Risks, each checked in task 4: the tarball misses the bundled copies (1.6; then a user install would try the registry for `@seance/*`); a bundled `private: true` package (allowed, `private` only blocks publishing that package); `files` drops `node_modules` (npm always includes bundled deps); npm 12.2.3 crashes here, so use `npx -y npm@11.21.3 pack -w seance-cli`.

`pack-bundled.mjs` (Node built-ins only): `copy` builds nothing itself (`prepack` runs `npm run build -w @seance/core -w @seance/ai -w seance-cli` first), then for core and ai copies `package.json`, `LICENSE` (root file) and `dist/**` where `isPackedFile(rel)` is true; uses `lstat` and `rm` on the link itself for 1.4. `isPackedFile(rel)` (pure, exported): true only for `package.json`, `LICENSE`, or a path under `dist/` that has no `.test.` and no `test-support/` segment.

**PBT** (`scripts/pack-bundled.test.ts`, fast-check): `isPackedFile`
- P1: any path with a `src/` segment, a `.test.` part or a `test-support/` segment is false.
- P2: `dist/<safe segments>.js` and `.d.ts` without those parts is true.
- P3: no path with `..`, a leading `/` or a drive letter is true.

## Netlify config (`apps/web/netlify.toml`)
```toml
[build]
  command = "npm run build:web"
  publish = "apps/web/dist"
[build.environment]
  NODE_VERSION = "22"
[functions]
  directory = "apps/web/netlify/functions"
  node_bundler = "esbuild"
[dev]
  framework = "#custom"
  command = "npm run preview -w @seance/web"   # npm run build, then vite preview --host 127.0.0.1 --port 5173 --strictPort
  targetPort = 5173
  port = 8888
  autoLaunch = false
[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "<req 2.3 value>"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "no-referrer"
    Permissions-Policy = "camera=(), microphone=(), geolocation=(), interest-cohort=()"
    X-Frame-Options = "DENY"
```
Why `apps/web`: Netlify finds the toml in the package directory, and the root stays free for other sites. Function `config` exports (rate limits, paths) are unchanged.

Test `apps/web/netlify/lib/netlify-toml.test.ts` (plain string checks): each header line above exactly once with that value; the CSP has no `'unsafe-inline'`, `'unsafe-eval'`, `*` or `http:`; the redirect block; `NODE_VERSION = "22"`; publish and functions paths exist on disk; `apps/web/index.html` has no `<script>` without `src` and no `style=`; no `netlify-cli` in any workspace `package.json`.

## Manual release (Vedant; the orchestrator copies this into TEST_PLAN.md)
1. `npx -y netlify-cli@27.20.1 login`
2. From the repo root: `npx -y netlify-cli@27.20.1 sites:create` (or `link`), then in the UI set Package directory `apps/web`, Base directory empty.
3. Set env vars by name from `.env.example` (values typed in, never pasted into chat): `npx -y netlify-cli@27.20.1 env:set <NAME> <value>` for each provider key, base URL and model name.
4. `npx -y netlify-cli@27.20.1 deploy --build --filter @seance/web` (draft), check, then the same with `--prod`.
5. Private window on the prod URL: demo quiz works, DevTools shows the 5 headers and no CSP errors, `POST /api/structure` returns JSON (not `index.html`), the deploy log lists the 2 rate-limit rules.
6. Set `DEFAULT_API_URL` in `packages/cli/src/hosted-api.ts` to the prod URL, `npm test`, commit `Task 10: set DEFAULT_API_URL`, push.
7. Repeat the pack check (task 4), then `npm login`, `npm view seance-cli` (still 404), `npx -y npm@11.21.3 publish -w seance-cli --access public`, then `npx -y seance-cli@0.1.0 --version` in a temp folder.
