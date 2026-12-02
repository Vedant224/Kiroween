// The CLI's HTTP client for the Seance hosted API (Task 8). One POST with a timeout, no redirects and a cap on the reply size.
// It never throws: every failure becomes a `reason` the caller prints. Tests pass a fake `fetch`.
import { API_LIMITS } from "@seance/core";

/** The deployed API address (the live Seance site, an origin with no path). `SEANCE_API_URL` in the shell overrides it. */
export const DEFAULT_API_URL = "https://seance-kiroween.netlify.app";

export const HOSTED_CLIENT_TIMEOUT_MS = 30_000;
/**
 * The API address to try: `SEANCE_API_URL` from the shell (an empty value turns the hosted API off), else `defaultApiUrl`, else `DEFAULT_API_URL`.
 * `defaultApiUrl: null` means no default; tests use it so they never depend on the real URL.
 */
export function apiUrlSetting(env: Readonly<Record<string, string | undefined>>, defaultApiUrl?: string | null): string | undefined {
  if (env.SEANCE_API_URL !== undefined) return env.SEANCE_API_URL;
  return defaultApiUrl === undefined ? DEFAULT_API_URL : (defaultApiUrl ?? undefined);
}

export type HostedReply =
  | { ok: true; json: unknown }
  | { ok: false; reason: "timeout" | "network" | "rate limited" | "invalid reply" | `HTTP ${number}` };

export interface HostedApi {
  /** The host (with port) shown to the user, for example `seance.netlify.app`. */
  host: string;
  post(path: "/api/quiz" | "/api/grade", body: unknown): Promise<HostedReply>;
}

/** An abort or a timeout of `AbortSignal.timeout` (the name depends on where it was thrown). */
function isTimeout(error: unknown): boolean {
  return typeof error === "object" && error !== null && ["TimeoutError", "AbortError"].includes((error as { name?: unknown }).name as string);
}

/** Reads at most `maxBytes` of the reply body as UTF-8 text; returns undefined when the body is bigger or not text. */
async function readCapped(response: Response, maxBytes: number): Promise<string | undefined> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function createHostedApi(url: URL, deps: { fetch?: typeof fetch; timeoutMs?: number } = {}): HostedApi {
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? HOSTED_CLIENT_TIMEOUT_MS;
  return {
    host: url.host,
    async post(path, body) {
      try {
        const response = await doFetch(new URL(path, url), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error", // a redirect could send the code to another server
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => undefined);
          return { ok: false, reason: response.status === 429 ? "rate limited" : `HTTP ${response.status}` };
        }
        const text = await readCapped(response, API_LIMITS.maxResponseBytes);
        if (text === undefined) return { ok: false, reason: "invalid reply" };
        try {
          return { ok: true, json: JSON.parse(text) as unknown };
        } catch {
          return { ok: false, reason: "invalid reply" };
        }
      } catch (error) {
        return { ok: false, reason: isTimeout(error) ? "timeout" : "network" };
      }
    },
  };
}
