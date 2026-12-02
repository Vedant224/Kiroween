# Release (Task 10 prep): publishable CLI + Netlify deploy config

Scope: make `seance-cli` packable and the web app deployable. No login, no deploy, no publish in this task (Vedant runs those, design "Manual release").

## 1. CLI package
1.1 THE SYSTEM SHALL rename `packages/cli` to `seance-cli`, version `0.1.0`, bin `seance` -> `./dist/index.js`, without `private`, with `files` `["dist", "README.md", "LICENSE"]`, `engines.node` `>=22.13.0`, `license` `MIT`, `repository`, `keywords`, `publishConfig.access` `public`.
1.2 THE SYSTEM SHALL list `@seance/core` and `@seance/ai` in `bundleDependencies`, and add their runtime deps `@babel/parser` 7.29.14, `@babel/types` 7.29.14, `zod` 4.6.7, `openai` 7.62.0 as direct `dependencies` of `seance-cli` at those exact versions (already in the lockfile, no new package).
1.3 WHEN `npm pack` runs for `seance-cli`, THE SYSTEM SHALL first (`prepack`) build core, ai and cli and place real copies (package.json, `dist/` without `*.test.*`, LICENSE) of core and ai in `packages/cli/node_modules/@seance/`, replacing any old copy or symlink there.
1.4 WHEN `npm pack` finishes, THE SYSTEM SHALL (`postpack`) remove `packages/cli/node_modules/@seance/`; IF the folder holds a symlink or junction, THE SYSTEM SHALL remove the link only, never its target.
1.5 THE SYSTEM SHALL keep `@seance/core` and `@seance/ai` private; the tarball SHALL contain no `src/`, test files, `.env`, `.seance/` or `.kiro/`.
1.6 IF the tarball lacks `node_modules/@seance/core/dist/index.js` or `node_modules/@seance/ai/dist/index.js`, THE SYSTEM SHALL fail the pack check (task 4), because a user install would then fetch `@seance/*` from a scope we do not own.
1.7 (changed Dec 2, release) THE SYSTEM SHALL set `DEFAULT_API_URL` to `https://seance-kiroween.netlify.app` (the live site, built by Netlify from GitHub). `QuizDeps` gets an optional `defaultApiUrl` (a string, or `null` for no default; absent means the constant) so tests do not depend on the real URL. WHEN there is no `SEANCE_API_URL` and no own keys and no `--offline`, THE SYSTEM SHALL ask the consent question of hosted-api 9.3 with the host `seance-kiroween.netlify.app`; the consent rules are unchanged.
1.8 THE SYSTEM SHALL update root scripts and comments from `-w @seance/cli` to `-w seance-cli`, and the `init` tip line to `npm install --save-dev seance-cli`.
1.9 `packages/power/mcp.json` already pins `seance-cli@0.1.0`; THE SYSTEM SHALL keep it in step with the CLI version (existing `power-files.test.ts` plus a version check).

## 2. Netlify deploy config (`apps/web/netlify.toml`)
2.1 THE SYSTEM SHALL keep `netlify.toml` in `apps/web` (the Netlify package directory) with build `command = "npm run build:web"` run from the repo root (base directory unset), `publish = "apps/web/dist"`, functions `directory = "apps/web/netlify/functions"`, and `[build.environment] NODE_VERSION = "22"`.
2.2 THE SYSTEM SHALL add the SPA fallback `[[redirects]] from = "/*" to = "/index.html" status = 200`; WHEN a request matches an `/api/*` function path, THE SYSTEM SHALL serve the function (v2 `config.path` wins over redirects).
2.3 THE SYSTEM SHALL send on `/*`: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()`, `X-Frame-Options: DENY`.
2.4 WHILE `netlify dev` runs, THE SYSTEM SHALL serve the built app through `vite preview` on `127.0.0.1:5173` so the same CSP applies (the Vite React dev preamble is an inline script that the CSP blocks).
2.5 THE SYSTEM SHALL set `server.host` and `preview.host` to `127.0.0.1` in `vite.config.ts` (web-app open question 9; loopback, allowed by web-app req 1.2).
2.6 THE SYSTEM SHALL NOT add `netlify-cli` or a TOML parser to any `package.json`.

## Open questions
1. **Bundling approach** (Dec 1, default taken, Vedant away): `bundleDependencies` + prepack copy, not a `dist/vendor/` copy with rewritten imports. See design.
2. **Base vs package directory** (Dec 1, default taken, Vedant away): Netlify's recommended monorepo setup, base unset (root install with the root lockfile), package directory `apps/web` (set in the UI only). Paths in the toml are then relative to the root, so local `netlify dev` runs from the root with `--filter @seance/web`; the old `netlify dev` in `apps/web` may stop working. Checked by Vedant.
3. **CSP under `netlify dev`** (Dec 1, default taken, Vedant away): dev uses `vite preview` of a fresh build (no hot reload). Plain `npm run dev -w @seance/web` keeps hot reload, without `/api` and without the CSP.
4. **`Referrer-Policy: no-referrer`** (Dec 1, default taken, Vedant away): stricter than `strict-origin-when-cross-origin`; the app links nowhere that needs a referrer.
5. **`NODE_VERSION = "22"`** (Dec 1, default taken, Vedant away): latest 22.x on Netlify, which is >= 22.13.
6. **Overrides do not reach users**: a user install of `seance-cli` resolves `@babel/parser`'s and the SDK's own ranges, not the root `overrides` (known limit; `npm audit` in the temp folder of task 4 records it).
7. **`--provenance`** needs a CI with OIDC; a local `npm publish` has none (known limit).
8. **`DEFAULT_API_URL`** (changed Dec 2, release) is `https://seance-kiroween.netlify.app` now (see 1.7). Before: it stayed `undefined` (Dec 1, default taken, Vedant away).
9. **Redirect vs functions order** (2.2) is from Netlify docs, not tested locally without a deploy; the private-window check in "Manual release" covers it.

- (found during build, Dec 1) Pack check: `npm pack` gives `seance-cli-0.1.0.tgz` (203 kB, 186 files) with `@seance/core` and `@seance/ai` bundled. Installed into an empty temp project: 125 packages, 0 vulnerabilities. `seance --version` prints 0.1.0; `init --yes` creates 12 files including `DECISIONS.md`; the first `sync` records a baseline, the second updates PROJECT.md, saves 5 questions and warns that DECISIONS.md has no new entry; `review` with no cards exits cleanly; `quiz` refuses to run without a terminal (expected, tested by hand); `seance mcp` answers `initialize` and lists 5 tools. The name `seance-cli` is free on npm (`seance` is taken). Windows opens `.tgz` files with WinRAR, so a command line that is only the tarball path opens WinRAR instead of running anything; that is why the first automated attempt kept stalling.
