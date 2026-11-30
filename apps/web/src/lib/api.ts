// The only place that calls the hosted API (requirements 8.1-8.6). `fetch` is passed in, so tests use a fake.
// Each call: check the body against the request schema and the size cap, POST with a timeout, read a capped reply, validate it.
import {
  API_LIMITS,
  GradeRequestSchema,
  QuizRequestSchema,
  StructureRequestSchema,
  StructureResponseSchema,
  parseGradeResponse,
  parseQuizResponse,
} from "@seance/core";
import type { GradeResponse, QuizItem, QuizResponse, SourceFile, StructureMap } from "@seance/core";
import { readApiReply } from "./api-reply.js";
import type { ApiFailure, ApiReply } from "./api-reply.js";

export interface ApiDeps {
  fetch: typeof fetch;
  timeoutMs?: { structure: number; quiz: number; grade: number };
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; failure: ApiFailure };

const DEFAULT_TIMEOUTS = { structure: 15_000, quiz: 30_000, grade: 30_000 };

/** Anything with a zod-style `safeParse`; the schemas come from core. */
interface Checker {
  safeParse(value: unknown): { success: boolean };
}

/** Reads the response body as text, stopping once it is over the reply cap so a huge reply is never held in memory. */
async function readCappedText(response: Response): Promise<string> {
  const cap = API_LIMITS.maxResponseBytes;
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total > cap) {
      await reader.cancel();
      break;
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

/** Sends one POST and returns the reply as JSON or a failure. Never throws. */
async function postJson(path: string, body: unknown, request: Checker, timeoutMs: number, deps: ApiDeps): Promise<ApiReply> {
  const text = JSON.stringify(body);
  if (!request.safeParse(body).success || new TextEncoder().encode(text).length > API_LIMITS.maxBodyBytes) {
    return { ok: false, failure: { kind: "invalid-request" } };
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ApiReply>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, failure: { kind: "timeout" } });
    }, timeoutMs);
  });
  const send = (async (): Promise<ApiReply> => {
    try {
      const response = await deps.fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
      const replyText = await readCappedText(response);
      return readApiReply({ status: response.status, text: replyText, retryAfter: response.headers.get("Retry-After") });
    } catch {
      return { ok: false, failure: { kind: "network" } };
    }
  })();
  try {
    return await Promise.race([send, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function timeouts(deps: ApiDeps) {
  return deps.timeoutMs ?? DEFAULT_TIMEOUTS;
}

const invalidReply = { ok: false, failure: { kind: "invalid-reply" } } as const;

/** `POST /api/structure`: the structure map of the files. */
export async function postStructure(files: SourceFile[], deps: ApiDeps): Promise<ApiResult<StructureMap>> {
  const reply = await postJson("/api/structure", { files }, StructureRequestSchema, timeouts(deps).structure, deps);
  if (!reply.ok) return reply;
  const parsed = StructureResponseSchema.safeParse(reply.json);
  return parsed.success ? { ok: true, value: parsed.data.map as StructureMap } : invalidReply;
}

/** `POST /api/quiz`: questions for the files. The reply keeps only questions that point at a file we sent. */
export async function postQuiz(files: SourceFile[], seed: number, attempt: number, deps: ApiDeps): Promise<ApiResult<QuizResponse>> {
  const reply = await postJson("/api/quiz", { files, seed, attempt }, QuizRequestSchema, timeouts(deps).quiz, deps);
  if (!reply.ok) return reply;
  const parsed = parseQuizResponse(reply.json, files.map((file) => file.path));
  return parsed === null ? invalidReply : { ok: true, value: parsed };
}

/** `POST /api/grade`: grades the answer to an explain question. */
export async function postGrade(item: QuizItem, answer: string, deps: ApiDeps): Promise<ApiResult<GradeResponse>> {
  const reply = await postJson("/api/grade", { item, answer }, GradeRequestSchema, timeouts(deps).grade, deps);
  if (!reply.ok) return reply;
  const parsed = parseGradeResponse(reply.json);
  return parsed === null ? invalidReply : { ok: true, value: parsed };
}
