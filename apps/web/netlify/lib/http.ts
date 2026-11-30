// Small HTTP helpers for the Netlify functions (Task 8): the types we use instead of @netlify/functions, a body reader
// with a size cap, a content-type check and JSON response builders. Uses only web-standard Request and Response.
import type { ApiErrorResponse } from "@seance/core";

/** The part of Netlify's function context we use. `ip` is the only source of the client address. */
export interface NetlifyContext {
  ip?: string;
  requestId?: string;
}

/** The `config` export of a function file. Netlify reads it statically at deploy, so it must be a literal object. */
export interface FunctionConfig {
  path: string;
  rateLimit?: { windowLimit: number; windowSize: number; aggregateBy: ("ip" | "domain")[] };
}

export type BodyRead = { ok: true; text: string } | { ok: false; code: "payload_too_large" | "invalid_json" };

/** True for `application/json`, any letter case, with optional parameters such as `; charset=utf-8`. */
export function isJsonContentType(header: string | null): boolean {
  if (header === null) return false;
  return (header.split(";")[0] ?? "").trim().toLowerCase() === "application/json";
}

/**
 * Reads the request body as UTF-8 text but stops as soon as more than `maxBytes` bytes have arrived.
 * A `Content-Length` above the cap is refused without reading. Bytes that are not valid UTF-8 give `invalid_json`.
 */
export async function readCappedBody(req: Request, maxBytes: number): Promise<BodyRead> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) return { ok: false, code: "payload_too_large" };
  if (req.body === null) return { ok: true, text: "" };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, code: "payload_too_large" };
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
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, code: "invalid_json" };
  }
}

/** A JSON response with the headers every response of the API has (requirements 8.1). No CORS headers on purpose. */
export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function errorResponse(error: ApiErrorResponse): Response {
  return jsonResponse(error.status, error.body, error.headers);
}
