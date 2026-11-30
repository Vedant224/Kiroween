// Checks the pasted file before anything is sent: not empty, a plain relative file name, a JS/TS extension, and small enough
// for the API body cap (measured with the largest seed and attempt, so the real request never grows past it). Pure.
import { API_LIMITS } from "@seance/core";
import type { SourceFile } from "@seance/core";

export type PasteCheck =
  | { ok: true; file: SourceFile; kb: number }
  | { ok: false; error: "empty" | "name" | "extension" | "too-large"; message: string };

const NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

export function checkPaste(name: string, content: string): PasteCheck {
  if (content.trim() === "") return { ok: false, error: "empty", message: "Paste some code first." };

  const path = name.trim();
  if (path.length < 1 || path.length > 100 || !NAME_PATTERN.test(path)) {
    return { ok: false, error: "name", message: "Use a file name like snippet.ts or src/app.tsx (letters, digits, . _ - and /)." };
  }

  const lower = path.toLowerCase();
  if (!EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return { ok: false, error: "extension", message: "The spirits read only JavaScript and TypeScript files (.js, .jsx, .mjs, .cjs, .ts, .tsx, .mts, .cts)." };
  }

  const file: SourceFile = { path, content };
  const worstBody = JSON.stringify({ files: [file], seed: API_LIMITS.maxSeed, attempt: API_LIMITS.maxAttempt });
  const bodyBytes = byteLength(worstBody);
  if (bodyBytes > API_LIMITS.maxBodyBytes) {
    return { ok: false, error: "too-large", message: `Your code is ${Math.ceil(bodyBytes / 1024)} KB with the request around it; the limit is 100 KB.` };
  }
  return { ok: true, file, kb: Math.ceil(byteLength(content) / 1024) };
}
