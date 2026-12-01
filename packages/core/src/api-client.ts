// Helpers for talking to the hosted API (Task 8), used by the CLI now and by the web app in Task 9: reading the API URL,
// fitting files under the body cap, and checking what the API sends back. Pure: no fetch, env or clock here.
import { API_LIMITS, GradeResponseSchema, QuizResponseSchema, type GradeResponse, type QuizResponse } from "./api-schemas.js";
import { QuizItemSchema, type QuizItem } from "./ai-schemas.js";
import { normalisePath } from "./map-basics.js";
import type { SourceFile } from "./structure-map.js";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Reads the API base URL (`SEANCE_API_URL`). Only `https:` is accepted, plus `http:` for localhost, 127.0.0.1 and [::1] (for `netlify dev`).
 * No username or password, no path, query or hash. Returns the origin as a URL, or undefined for anything else. Never throws.
 */
export function parseApiUrl(text: string | undefined): URL | undefined {
  if (typeof text !== "string" || text.trim() === "") return undefined;
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  const protocolOk = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  if (!protocolOk || url.username !== "" || url.password !== "") return undefined;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return undefined;
  return new URL(url.origin);
}

/**
 * Keeps the longest prefix of `files` whose request body (`{ files, seed, attempt, decision? }` as JSON) is at most `maxBytes` UTF-8 bytes.
 * `dropped` is how many files were left out.
 */
export function fitQuizFiles(
  files: readonly SourceFile[],
  extra: { seed: number; attempt: number; decision?: string },
  maxBytes: number = API_LIMITS.maxBodyBytes,
): { files: SourceFile[]; dropped: number } {
  const encoder = new TextEncoder();
  const kept: SourceFile[] = [];
  for (const file of files) {
    const candidate = [...kept, file];
    const size = encoder.encode(JSON.stringify({ files: candidate, seed: extra.seed, attempt: extra.attempt, ...(extra.decision === undefined ? {} : { decision: extra.decision }) })).length;
    if (size > maxBytes) break;
    kept.push(file);
  }
  return { files: kept, dropped: files.length - kept.length };
}

/**
 * Checks a quiz reply. Keeps the questions that pass `QuizItemSchema` and point at a file that was sent;
 * returns null when the reply has the wrong shape or no question is left. Never throws.
 */
export function parseQuizResponse(json: unknown, sentPaths: readonly string[]): QuizResponse | null {
  const parsed = QuizResponseSchema.safeParse(json);
  if (!parsed.success) return null;
  const sent = new Set(sentPaths.map(normalisePath));
  const questions: QuizItem[] = [];
  for (const candidate of parsed.data.questions) {
    const item = QuizItemSchema.safeParse(candidate);
    if (!item.success) continue;
    const path = item.data.source?.path;
    if (path !== undefined && sent.has(path)) questions.push(item.data as QuizItem);
  }
  if (questions.length === 0) return null;
  return { questions, servedBy: parsed.data.servedBy, ...(parsed.data.model === undefined ? {} : { model: parsed.data.model }) };
}

/** Checks a grade reply; null when it has the wrong shape. Never throws. */
export function parseGradeResponse(json: unknown): GradeResponse | null {
  const parsed = GradeResponseSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
