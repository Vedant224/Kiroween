// Plain-text checks of apps/web/netlify.toml (no TOML parser): build and function paths, SPA redirect, the five security headers,
// a strict CSP, an index.html without inline script or style, and no netlify-cli in any package.json.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB = fileURLToPath(new URL("../../", import.meta.url));
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const toml = readFileSync(WEB + "netlify.toml", "utf8");
const lines = toml.split(/\r?\n/).map((line) => line.trim());

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const HEADERS: Record<string, string> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "X-Frame-Options": "DENY",
};

describe("netlify.toml", () => {
  it("sends each of the five headers exactly once, on /*", () => {
    for (const [name, value] of Object.entries(HEADERS)) {
      expect(lines.filter((line) => line === `${name} = "${value}"`), name).toHaveLength(1);
      expect(lines.filter((line) => line.startsWith(`${name} =`)), name).toHaveLength(1);
    }
    expect(lines.filter((line) => line === "[[headers]]")).toHaveLength(1);
    expect(lines).toContain('for = "/*"');
  });

  it("has a CSP without unsafe-inline, unsafe-eval, wildcards or http:", () => {
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval|\*|http:/);
    const line = lines.find((l) => l.startsWith("Content-Security-Policy ="));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/unsafe-inline|unsafe-eval|\*|http:/);
  });

  it("has the SPA redirect block", () => {
    const start = lines.indexOf("[[redirects]]");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(lines.slice(start + 1, start + 4)).toEqual(['from = "/*"', 'to = "/index.html"', "status = 200"]);
    expect(lines.filter((line) => line === "[[redirects]]")).toHaveLength(1);
  });

  it("builds from the repo root with Node 22", () => {
    expect(lines).toContain('command = "npm run build:web"');
    expect(lines).toContain('NODE_VERSION = "22"');
    expect(lines.some((line) => line.startsWith("base ="))).toBe(false);
  });

  it("points publish and functions at folders that exist", () => {
    const publish = /^\s*publish = "(.+)"$/m.exec(toml)?.[1];
    const functions = /^\[functions\]\s+directory = "(.+)"$/m.exec(toml)?.[1];
    expect(publish).toBe("apps/web/dist");
    expect(functions).toBe("apps/web/netlify/functions");
    // dist exists only after a build, so check its parent (the app) and that Vite's outDir is the default `dist`.
    expect(existsSync(ROOT + "apps/web/index.html")).toBe(true);
    expect(existsSync(ROOT + (functions ?? "missing"))).toBe(true);
    expect(readFileSync(WEB + "vite.config.ts", "utf8")).not.toContain("outDir");
  });

  it("runs the dev server through vite preview on loopback", () => {
    expect(lines).toContain('command = "npm run preview -w @seance/web"');
    expect(lines).toContain("targetPort = 5173");
    const web = JSON.parse(readFileSync(WEB + "package.json", "utf8")) as { scripts: Record<string, string> };
    expect(web.scripts["preview"]).toBe("npm run build && vite preview --host 127.0.0.1 --port 5173 --strictPort");
    const vite = readFileSync(WEB + "vite.config.ts", "utf8");
    expect(vite).toContain('server: { host: "127.0.0.1"');
    expect(vite).toContain('preview: { host: "127.0.0.1"');
  });
});

describe("index.html and package files", () => {
  it("has no inline script and no style attribute (the CSP would block them)", () => {
    const html = readFileSync(WEB + "index.html", "utf8");
    for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) expect(tag).toMatch(/\bsrc=/);
    expect(html).not.toMatch(/<script\b[^>]*>\s*[^<\s]/i);
    expect(html).not.toMatch(/\bstyle=/i);
    expect(html).not.toMatch(/<style\b/i);
  });

  it("does not list netlify-cli in any package.json", () => {
    const files = [ROOT + "package.json"];
    for (const group of ["packages", "apps"]) {
      for (const name of readdirSync(ROOT + group)) {
        const path = `${ROOT}${group}/${name}/package.json`;
        if (existsSync(path)) files.push(path);
      }
    }
    expect(files.length).toBeGreaterThan(4);
    for (const file of files) expect(readFileSync(file, "utf8"), file).not.toContain("netlify-cli");
  });
});
