// Tests for http.ts: the content-type check, the capped body reader and the response headers. No network.
import { describe, expect, it } from "vitest";
import { apiError } from "@seance/core";
import { errorResponse, isJsonContentType, jsonResponse, readCappedBody } from "./http.js";

const request = (body: RequestInit["body"], headers: Record<string, string> = {}) =>
  new Request("https://seance.test/x", { method: "POST", headers, body });

describe("isJsonContentType", () => {
  it("accepts application/json with parameters in any case", () => {
    for (const ok of ["application/json", "Application/JSON", "application/json; charset=utf-8", " application/json ;charset=UTF-8"]) {
      expect(isJsonContentType(ok)).toBe(true);
    }
  });
  it("rejects everything else", () => {
    for (const bad of [null, "", "text/plain", "application/jsonp", "application/x-www-form-urlencoded", "application/ld+json", "json"]) {
      expect(isJsonContentType(bad)).toBe(false);
    }
  });
});

describe("readCappedBody", () => {
  it("reads a body under the cap, and one of exactly the cap", async () => {
    expect(await readCappedBody(request("hello"), 10)).toEqual({ ok: true, text: "hello" });
    expect(await readCappedBody(request("a".repeat(10)), 10)).toEqual({ ok: true, text: "a".repeat(10) });
  });

  it("refuses one byte more than the cap", async () => {
    expect(await readCappedBody(request("a".repeat(11)), 10)).toEqual({ ok: false, code: "payload_too_large" });
  });

  it("counts bytes, not characters", async () => {
    // "é" is 1 character but 2 bytes in UTF-8: 6 of them are 6 characters (under the cap of 10) and 12 bytes (over it).
    expect(await readCappedBody(request("é".repeat(6)), 10)).toEqual({ ok: false, code: "payload_too_large" });
  });

  it("returns an empty text for a missing body", async () => {
    expect(await readCappedBody(new Request("https://seance.test/x", { method: "POST" }), 10)).toEqual({ ok: true, text: "" });
  });

  it("drops a BOM and rejects bytes that are not UTF-8", async () => {
    expect(await readCappedBody(request(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d])), 10)).toEqual({ ok: true, text: "{}" });
    expect(await readCappedBody(request(new Uint8Array([0xff, 0xfe])), 10)).toEqual({ ok: false, code: "invalid_json" });
  });

  it("ignores a Content-Length that is not a plain number", async () => {
    expect(await readCappedBody(request("hi", { "content-length": "abc" }), 10)).toEqual({ ok: true, text: "hi" });
  });
});

describe("jsonResponse and errorResponse", () => {
  it("sets the three headers and keeps extra headers", async () => {
    const response = jsonResponse(200, { a: 1 }, { "X-Extra": "1" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-extra")).toBe("1");
    expect(await response.json()).toEqual({ a: 1 });
  });

  it("turns an ApiErrorResponse into a Response with its status and headers", async () => {
    const response = errorResponse(apiError("rate_limited", { retryAfterSec: 5 }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
  });
});
