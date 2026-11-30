// Reading API replies without trusting them: status and text in, a typed success or failure out, and the fixed messages
// the page shows for each failure. Pure: no fetch, no DOM. The server's own error text is never shown.
import { API_LIMITS, ApiErrorSchema } from "@seance/core";
import type { ApiErrorCode } from "@seance/core";

export type ApiFailure =
  | { kind: "http"; status: number; code?: ApiErrorCode; retryAfterSec?: number }
  | { kind: "network" }
  | { kind: "timeout" }
  | { kind: "invalid-reply" }
  | { kind: "invalid-request" };

export type ApiReply = { ok: true; json: unknown } | { ok: false; failure: ApiFailure };

const MAX_RETRY_AFTER_SEC = 3_600;

/** `Retry-After` as whole seconds (1 to 3 600), or undefined for anything else, HTTP dates included. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return undefined;
  const seconds = Number(trimmed);
  if (seconds === 0) return undefined;
  return Math.min(seconds, MAX_RETRY_AFTER_SEC);
}

/** Turns a status and the reply text into JSON or a failure. Never throws. */
export function readApiReply(input: { status: number; text: string; retryAfter: string | null }): ApiReply {
  const { status, text, retryAfter } = input;
  if (new TextEncoder().encode(text).length > API_LIMITS.maxResponseBytes) {
    return status === 200 ? { ok: false, failure: { kind: "invalid-reply" } } : { ok: false, failure: { kind: "http", status } };
  }
  if (status === 200) {
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, failure: { kind: "invalid-reply" } };
    }
  }
  const failure: ApiFailure = { kind: "http", status };
  try {
    const error = ApiErrorSchema.safeParse(JSON.parse(text));
    if (error.success) failure.code = error.data.error.code;
  } catch {
    // Not JSON: the status alone decides the message.
  }
  if (status === 429) {
    const seconds = parseRetryAfter(retryAfter);
    if (seconds !== undefined) failure.retryAfterSec = seconds;
  }
  return { ok: false, failure };
}

/** The sentence the page shows for a failure (requirement 8.5). */
export function failureMessage(failure: ApiFailure): string {
  switch (failure.kind) {
    case "invalid-request":
      return "This request is not valid and was not sent. Reload the page and try again.";
    case "network":
      return "Could not reach the Seance API. Check your connection and try again.";
    case "timeout":
      return "The spirits took too long to answer. Try again.";
    case "invalid-reply":
      return "The Seance API sent a reply we could not read. Try again later.";
    case "http":
      break;
  }
  const { status } = failure;
  if (status === 400 || status === 415) return "The Seance API could not read the request. Reload the page and try again.";
  if (status === 413) return "That is more than 100 KB of code. Paste a smaller file.";
  if (status === 422) return "This code is too large or unusual to map. Try a smaller file.";
  if (status === 429) {
    const seconds = failure.retryAfterSec;
    return seconds === undefined ? "The spirits need a rest. Try again in a minute." : `The spirits need a rest. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  }
  if (status >= 400 && status <= 499) return `The Seance API is not available here (HTTP ${status}). Run the app with netlify dev or use the deployed site.`;
  return `Something went wrong on our side (HTTP ${status}). Try again later.`;
}

/** A short reason for the "Seance API unavailable ({reason})" lines. */
export function failureReason(failure: ApiFailure): string {
  switch (failure.kind) {
    case "invalid-request":
      return "invalid request";
    case "network":
      return "network";
    case "timeout":
      return "timeout";
    case "invalid-reply":
      return "invalid reply";
    case "http":
      return failure.status === 429 ? "rate limited" : `HTTP ${failure.status}`;
  }
}
