// Tests for api-errors.ts: example E3, one example per code, and property P5.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { API_ERROR_CODES, ApiErrorSchema, apiError, type ApiErrorCode } from "./api-errors.js";

describe("apiError examples", () => {
  it("E3: rate_limited carries Retry-After and the number of seconds", () => {
    expect(apiError("rate_limited", { retryAfterSec: 58 })).toEqual({
      status: 429,
      headers: { "Retry-After": "58" },
      body: { error: { code: "rate_limited", message: "Too many requests. Try again in 58 seconds." } },
    });
    expect(apiError("rate_limited", { retryAfterSec: 1 }).body.error.message).toBe("Too many requests. Try again in 1 second.");
  });

  it("E3: invalid_body names the path, default (root)", () => {
    expect(apiError("invalid_body", { path: "files.0.path" }).body.error.message).toBe("The request body is not valid at files.0.path.");
    expect(apiError("invalid_body").body.error.message).toBe("The request body is not valid at (root).");
  });

  it("E3: rate_limited without a whole retryAfterSec throws RangeError", () => {
    expect(() => apiError("rate_limited")).toThrow(RangeError);
    expect(() => apiError("rate_limited", { retryAfterSec: 0 })).toThrow(RangeError);
    expect(() => apiError("rate_limited", { retryAfterSec: 1.5 })).toThrow(RangeError);
  });

  it("gives every other code its status and message", () => {
    const expected: Record<string, [number, string]> = {
      method_not_allowed: [405, "Use POST for this endpoint."],
      unsupported_media_type: [415, "Send the body as JSON (Content-Type: application/json)."],
      payload_too_large: [413, "The request is larger than 100 KB. Send fewer or smaller files."],
      invalid_json: [400, "The body is not valid JSON."],
      map_too_large: [422, "This code is too large or unusual to map. Try fewer or smaller files."],
      internal: [500, "Something went wrong on our side. Try again later."],
    };
    for (const [code, [status, message]] of Object.entries(expected)) {
      const response = apiError(code as ApiErrorCode);
      expect(response.status).toBe(status);
      expect(response.body.error).toEqual({ code, message });
    }
  });

  it("only method_not_allowed has an Allow header", () => {
    expect(apiError("method_not_allowed").headers).toEqual({ Allow: "POST" });
    expect(apiError("internal").headers).toEqual({});
  });
});

describe("P5: apiError properties", () => {
  it("every code gives a valid error body with status 400..599", () => {
    fc.assert(
      fc.property(fc.constantFrom(...API_ERROR_CODES), fc.integer({ min: 1, max: 3_600 }), fc.string({ maxLength: 300 }), (code, retryAfterSec, path) => {
        const response = apiError(code, { retryAfterSec, path });
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.status).toBeLessThanOrEqual(599);
        expect(ApiErrorSchema.safeParse(response.body).success).toBe(true);
        expect(response.body.error.message).not.toContain("{path}");
        expect(response.body.error.message).not.toContain("{n}");
        if (!path.includes("{")) expect(response.body.error.message).not.toContain("{");
        if (code === "rate_limited") expect(response.headers["Retry-After"]).toBe(String(retryAfterSec));
      }),
    );
  });

  it("a path longer than 120 characters is cut", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 121, maxLength: 400 }), (path) => {
        const message = apiError("invalid_body", { path }).body.error.message;
        expect(message).toBe(`The request body is not valid at ${path.slice(0, 120)}.`);
      }),
    );
  });
});
