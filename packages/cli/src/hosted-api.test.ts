// Tests for the hosted API client (C2 at the HTTP level): a fake fetch, no network.
import { describe, expect, it } from "vitest";
import { DEFAULT_API_URL, HOSTED_CLIENT_TIMEOUT_MS, apiUrlSetting, createHostedApi } from "./hosted-api.js";

const URL_OK = new URL("https://api.test");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("createHostedApi", () => {
  it("has the live site as default URL (an https origin, no path, no trailing slash) and a 30 s timeout", () => {
    expect(DEFAULT_API_URL).toBe("https://seance-kiroween.netlify.app");
    const parsed = new URL(DEFAULT_API_URL);
    expect(parsed.protocol).toBe("https:");
    expect(DEFAULT_API_URL).toBe(parsed.origin);
    expect(DEFAULT_API_URL.endsWith("/")).toBe(false);
    expect(HOSTED_CLIENT_TIMEOUT_MS).toBe(30_000);
  });
  it("apiUrlSetting: SEANCE_API_URL wins (even empty), then the injected default, then the constant", () => {
    expect(apiUrlSetting({ SEANCE_API_URL: "https://x.test" }, null)).toBe("https://x.test");
    expect(apiUrlSetting({ SEANCE_API_URL: "" })).toBe("");
    expect(apiUrlSetting({}, null)).toBeUndefined();
    expect(apiUrlSetting({}, "https://y.test")).toBe("https://y.test");
    expect(apiUrlSetting({})).toBe(DEFAULT_API_URL);
  });

  it("posts JSON to the path, refuses redirects and returns the parsed reply", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const api = createHostedApi(URL_OK, {
      fetch: async (url, init) => {
        seen.push({ url: String(url), init: init ?? {} });
        return json({ hello: "world" });
      },
    });
    expect(api.host).toBe("api.test");
    expect(await api.post("/api/quiz", { files: [] })).toEqual({ ok: true, json: { hello: "world" } });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://api.test/api/quiz");
    expect(seen[0]?.init.method).toBe("POST");
    expect(seen[0]?.init.redirect).toBe("error");
    expect(seen[0]?.init.headers).toEqual({ "content-type": "application/json" });
    expect(seen[0]?.init.body).toBe(JSON.stringify({ files: [] }));
    expect(seen[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps the port in the host", () => {
    expect(createHostedApi(new URL("http://localhost:8888")).host).toBe("localhost:8888");
  });

  it("429 (even with an HTML body) is `rate limited`", async () => {
    const api = createHostedApi(URL_OK, { fetch: async () => new Response("<html>Too many</html>", { status: 429 }) });
    expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: "rate limited" });
  });

  it("other non-200 statuses give HTTP {status}", async () => {
    for (const status of [400, 413, 500, 503, 201]) {
      const api = createHostedApi(URL_OK, { fetch: async () => json({ error: "x" }, status) });
      expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: `HTTP ${status}` });
    }
  });

  it("a redirect or any other fetch failure is `network`", async () => {
    const api = createHostedApi(URL_OK, {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: "network" });
  });

  it("an abort or timeout error is `timeout`", async () => {
    for (const name of ["AbortError", "TimeoutError"]) {
      const api = createHostedApi(URL_OK, {
        fetch: async () => {
          throw new DOMException("stop", name);
        },
      });
      expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: "timeout" });
    }
  });

  it("really times out when the fetch never answers", async () => {
    const api = createHostedApi(URL_OK, {
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    });
    expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: "timeout" });
  });

  it("a reply over 262 144 bytes is `invalid reply`", async () => {
    const api = createHostedApi(URL_OK, { fetch: async () => new Response("a".repeat(262_145), { status: 200 }) });
    expect(await api.post("/api/quiz", {})).toEqual({ ok: false, reason: "invalid reply" });
    const exact = createHostedApi(URL_OK, { fetch: async () => new Response(JSON.stringify("a".repeat(262_144 - 2)), { status: 200 }) });
    expect((await exact.post("/api/quiz", {})).ok).toBe(true);
  });

  it("a reply that is not JSON or not UTF-8 is `invalid reply`", async () => {
    const text = createHostedApi(URL_OK, { fetch: async () => new Response("<html>", { status: 200 }) });
    expect(await text.post("/api/quiz", {})).toEqual({ ok: false, reason: "invalid reply" });
    const bytes = createHostedApi(URL_OK, { fetch: async () => new Response(new Uint8Array([0xff, 0xfe]), { status: 200 }) });
    expect(await bytes.post("/api/quiz", {})).toEqual({ ok: false, reason: "invalid reply" });
  });
});
