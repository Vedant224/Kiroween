// Tests for reply reading and failure messages: examples X1-X3, properties W2, W4, W5.
import fc from "fast-check";
import { API_ERROR_CODES } from "@seance/core";
import { describe, expect, it } from "vitest";
import { failureMessage, failureReason, parseRetryAfter, readApiReply } from "./api-reply.js";
import type { ApiFailure } from "./api-reply.js";

describe("failureMessage and failureReason (X1)", () => {
  it("words the 429 cases", () => {
    expect(failureMessage({ kind: "http", status: 429, retryAfterSec: 12 })).toBe("The spirits need a rest. Try again in 12 seconds.");
    expect(failureMessage({ kind: "http", status: 429, retryAfterSec: 1 })).toBe("The spirits need a rest. Try again in 1 second.");
    expect(failureMessage({ kind: "http", status: 429 })).toBe("The spirits need a rest. Try again in a minute.");
  });

  it("words a 404 and gives a reason", () => {
    expect(failureMessage({ kind: "http", status: 404 })).toBe(
      "The Seance API is not available here (HTTP 404). Run the app with netlify dev or use the deployed site.",
    );
    expect(failureReason({ kind: "http", status: 503 })).toBe("HTTP 503");
    expect(failureReason({ kind: "http", status: 429 })).toBe("rate limited");
    expect(failureReason({ kind: "network" })).toBe("network");
    expect(failureReason({ kind: "timeout" })).toBe("timeout");
    expect(failureReason({ kind: "invalid-reply" })).toBe("invalid reply");
    expect(failureReason({ kind: "invalid-request" })).toBe("invalid request");
  });

  it("words the other statuses", () => {
    expect(failureMessage({ kind: "http", status: 413 })).toBe("That is more than 100 KB of code. Paste a smaller file.");
    expect(failureMessage({ kind: "http", status: 422 })).toBe("This code is too large or unusual to map. Try a smaller file.");
    expect(failureMessage({ kind: "http", status: 400 })).toBe("The Seance API could not read the request. Reload the page and try again.");
    expect(failureMessage({ kind: "http", status: 415 })).toBe("The Seance API could not read the request. Reload the page and try again.");
    expect(failureMessage({ kind: "http", status: 502 })).toBe("Something went wrong on our side (HTTP 502). Try again later.");
    expect(failureMessage({ kind: "timeout" })).toBe("The spirits took too long to answer. Try again.");
  });
});

describe("parseRetryAfter (X2)", () => {
  it("reads whole seconds", () => {
    expect(parseRetryAfter("12")).toBe(12);
    expect(parseRetryAfter(" 7 ")).toBe(7);
    expect(parseRetryAfter("99999")).toBe(3_600);
  });

  it("ignores everything else", () => {
    for (const value of ["0", "abc", "", null, "Wed, 21 Oct 2026 07:28:00 GMT", "-5", "1.5", "1234567890"]) {
      expect(parseRetryAfter(value)).toBeUndefined();
    }
  });
});

describe("readApiReply (X3)", () => {
  it("reads a 200 JSON reply", () => {
    expect(readApiReply({ status: 200, text: '{"a":1}', retryAfter: null })).toEqual({ ok: true, json: { a: 1 } });
  });

  it("rejects a 200 reply that is not JSON", () => {
    expect(readApiReply({ status: 200, text: "<html>", retryAfter: null })).toEqual({ ok: false, failure: { kind: "invalid-reply" } });
  });

  it("reads the code of an API error", () => {
    const text = '{"error":{"code":"payload_too_large","message":"x"}}';
    expect(readApiReply({ status: 413, text, retryAfter: null })).toEqual({ ok: false, failure: { kind: "http", status: 413, code: "payload_too_large" } });
  });

  it("reads Retry-After of a plain 429", () => {
    expect(readApiReply({ status: 429, text: "Too Many Requests", retryAfter: "30" })).toEqual({
      ok: false,
      failure: { kind: "http", status: 429, retryAfterSec: 30 },
    });
  });

  it("treats a reply over the size cap as unreadable", () => {
    const big = "a".repeat(262_145);
    expect(readApiReply({ status: 200, text: big, retryAfter: null })).toEqual({ ok: false, failure: { kind: "invalid-reply" } });
    expect(readApiReply({ status: 500, text: big, retryAfter: null })).toEqual({ ok: false, failure: { kind: "http", status: 500 } });
  });
});

describe("properties", () => {
  it("W2: readApiReply never throws and is ok only for a 200 JSON reply", () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), fc.string({ maxLength: 120 }), fc.option(fc.string({ maxLength: 20 }), { nil: null }), (status, text, retryAfter) => {
        const reply = readApiReply({ status, text, retryAfter });
        if (reply.ok) {
          expect(status).toBe(200);
          expect(() => JSON.parse(text)).not.toThrow();
        } else if (reply.failure.kind === "http" && reply.failure.status === 429 && reply.failure.retryAfterSec !== undefined) {
          expect(Number.isInteger(reply.failure.retryAfterSec)).toBe(true);
          expect(reply.failure.retryAfterSec).toBeGreaterThanOrEqual(1);
          expect(reply.failure.retryAfterSec).toBeLessThanOrEqual(3_600);
        }
      }),
    );
  });

  const arbFailure: fc.Arbitrary<ApiFailure> = fc.oneof(
    fc.constantFrom<ApiFailure>({ kind: "network" }, { kind: "timeout" }, { kind: "invalid-reply" }, { kind: "invalid-request" }),
    fc
      .record({
        status: fc.integer({ min: 100, max: 599 }),
        code: fc.option(fc.constantFrom(...API_ERROR_CODES), { nil: undefined }),
        retryAfterSec: fc.option(fc.integer({ min: 1, max: 3_600 }), { nil: undefined }),
      })
      .map(({ status, code, retryAfterSec }): ApiFailure => {
        const failure: ApiFailure = { kind: "http", status };
        if (code !== undefined) failure.code = code;
        if (retryAfterSec !== undefined) failure.retryAfterSec = retryAfterSec;
        return failure;
      }),
  );

  it("W4: messages and reasons are short, complete sentences without leftovers", () => {
    fc.assert(
      fc.property(arbFailure, (failure) => {
        for (const text of [failureMessage(failure), failureReason(failure)]) {
          expect(text.length).toBeGreaterThan(0);
          expect(text.length).toBeLessThanOrEqual(200);
          expect(text).not.toMatch(/[{}]|undefined|NaN/);
        }
        if (failure.kind === "http" && failure.status === 429 && failure.retryAfterSec !== undefined) {
          expect(failureMessage(failure)).toContain(String(failure.retryAfterSec));
        }
      }),
    );
  });

  it("W5: parseRetryAfter gives undefined or 1..3600, and the number for digits", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 20 }), fc.constant(null)), (value) => {
        const seconds = parseRetryAfter(value);
        if (seconds !== undefined) {
          expect(Number.isInteger(seconds)).toBe(true);
          expect(seconds).toBeGreaterThanOrEqual(1);
          expect(seconds).toBeLessThanOrEqual(3_600);
        }
      }),
    );
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3_600 }), fc.constantFrom("", " ", "  ", "\t"), fc.constantFrom("", " ", "\n"), (seconds, before, after) => {
        expect(parseRetryAfter(`${before}${seconds}${after}`)).toBe(seconds);
      }),
    );
  });
});
