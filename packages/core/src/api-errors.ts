// The error responses of the hosted API (Task 8): code -> HTTP status, headers and a fixed friendly message.
// Pure: the Netlify handlers turn an ApiErrorResponse into a Response.
import { z } from "zod";

export const API_ERROR_CODES = [
  "method_not_allowed",
  "rate_limited",
  "unsupported_media_type",
  "payload_too_large",
  "invalid_json",
  "invalid_body",
  "map_too_large",
  "internal",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** The JSON body of every error response. */
export const ApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum(API_ERROR_CODES),
    message: z.string().min(1).max(200),
  }),
});

export interface ApiErrorResponse {
  status: number;
  headers: Record<string, string>;
  body: { error: { code: ApiErrorCode; message: string } };
}

const MAX_PATH_CHARS = 120;

const STATUS: Record<ApiErrorCode, number> = {
  method_not_allowed: 405,
  rate_limited: 429,
  unsupported_media_type: 415,
  payload_too_large: 413,
  invalid_json: 400,
  invalid_body: 400,
  map_too_large: 422,
  internal: 500,
};

const MESSAGE: Record<Exclude<ApiErrorCode, "rate_limited" | "invalid_body">, string> = {
  method_not_allowed: "Use POST for this endpoint.",
  unsupported_media_type: "Send the body as JSON (Content-Type: application/json).",
  payload_too_large: "The request is larger than 100 KB. Send fewer or smaller files.",
  invalid_json: "The body is not valid JSON.",
  map_too_large: "This code is too large or unusual to map. Try fewer or smaller files.",
  internal: "Something went wrong on our side. Try again later.",
};

/**
 * Builds the error response for a code. `rate_limited` needs `retryAfterSec` (a whole number of at least 1), else it throws a RangeError.
 * `path` (for `invalid_body`) is cut to 120 characters and is never user text: it comes from our own schemas.
 */
export function apiError(code: ApiErrorCode, detail: { retryAfterSec?: number; path?: string } = {}): ApiErrorResponse {
  const headers: Record<string, string> = {};
  let message: string;
  if (code === "rate_limited") {
    const seconds = detail.retryAfterSec;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1) {
      throw new RangeError("rate_limited needs retryAfterSec, a whole number of at least 1");
    }
    headers["Retry-After"] = String(seconds);
    message = `Too many requests. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  } else if (code === "invalid_body") {
    const path = (detail.path ?? "(root)").slice(0, MAX_PATH_CHARS);
    message = `The request body is not valid at ${path === "" ? "(root)" : path}.`;
  } else {
    message = MESSAGE[code];
    if (code === "method_not_allowed") headers.Allow = "POST";
  }
  return { status: STATUS[code], headers, body: { error: { code, message } } };
}
