// Tests for providers.ts: config reading (E9) and the real `openai` client with an injected fetch (E10). No network.
import { describe, expect, it } from "vitest";
import { createOpenAiClientFactory, ProviderCallError, readChainConfig, type ProviderConfig } from "./providers.js";

const FULL_ENV = {
  GEMINI_API_KEY: "g-key",
  GEMINI_MODEL: "gemini-model",
  OPENROUTER_API_KEY: "o-key",
  OPENROUTER_MODEL: "or-model",
  NVIDIA_API_KEY: "n-key",
  NVIDIA_MODEL: "nv-model",
};

describe("readChainConfig", () => {
  it("returns the configured providers in chain order with default URLs and timeouts", () => {
    const config = readChainConfig(FULL_ENV);
    expect(config.providers.map((p) => p.name)).toEqual(["gemini", "openrouter", "nvidia"]);
    expect(config.unconfigured).toEqual([]);
    expect(config.providers[0]?.baseURL).toBe("https://generativelanguage.googleapis.com/v1beta/openai/");
    expect(config.providers[2]?.baseURL).toBe("https://integrate.api.nvidia.com/v1");
    expect(config.providerTimeoutMs).toBe(8_000);
    expect(config.chainTimeoutMs).toBe(20_000);
  });

  it("lists a provider as unconfigured when its key or model is missing or blank", () => {
    const config = readChainConfig({ ...FULL_ENV, GEMINI_API_KEY: "   ", OPENROUTER_MODEL: undefined });
    expect(config.providers.map((p) => p.name)).toEqual(["nvidia"]);
    expect(config.unconfigured).toEqual(["gemini", "openrouter"]);
  });

  it("lists all three as unconfigured for an empty env", () => {
    const config = readChainConfig({});
    expect(config.providers).toEqual([]);
    expect(config.unconfigured).toEqual(["gemini", "openrouter", "nvidia"]);
  });

  it("uses a custom https base URL, treats a blank one as missing, and rejects http: URLs (E9)", () => {
    const config = readChainConfig({
      ...FULL_ENV,
      GEMINI_BASE_URL: "https://proxy.example.com/v1",
      OPENROUTER_BASE_URL: "",
      NVIDIA_BASE_URL: "http://integrate.api.nvidia.com/v1",
    });
    expect(config.providers.map((p) => [p.name, p.baseURL])).toEqual([
      ["gemini", "https://proxy.example.com/v1"],
      ["openrouter", "https://openrouter.ai/api/v1"],
    ]);
    expect(config.unconfigured).toEqual(["nvidia"]);
    expect(readChainConfig({ ...FULL_ENV, GEMINI_BASE_URL: "not a url" }).unconfigured).toEqual(["gemini"]);
  });

  it("rejects a base URL that has a username or a password (changed after review)", () => {
    for (const url of ["https://user:pass@proxy.example.com/v1", "https://user@proxy.example.com/v1", "https://:secret@proxy.example.com/v1"]) {
      const config = readChainConfig({ ...FULL_ENV, GEMINI_BASE_URL: url });
      expect(config.unconfigured).toEqual(["gemini"]);
      expect(JSON.stringify(config)).not.toContain("secret");
    }
    expect(readChainConfig({ ...FULL_ENV, GEMINI_BASE_URL: "https://proxy.example.com:8443/v1" }).unconfigured).toEqual([]);
  });

  it("reads timeouts and falls back to the default for bad values (E9)", () => {
    expect(readChainConfig({ AI_PROVIDER_TIMEOUT_MS: "3000", AI_CHAIN_TIMEOUT_MS: "9000" })).toMatchObject({
      providerTimeoutMs: 3_000,
      chainTimeoutMs: 9_000,
    });
    for (const bad of ["abc", "999", "60001", "1.5", "-5", "", "1e3", "0x10"]) {
      expect(readChainConfig({ AI_PROVIDER_TIMEOUT_MS: bad }).providerTimeoutMs).toBe(8_000);
    }
    expect(readChainConfig({ AI_CHAIN_TIMEOUT_MS: "120001" }).chainTimeoutMs).toBe(20_000);
    expect(readChainConfig({ AI_CHAIN_TIMEOUT_MS: "120000" }).chainTimeoutMs).toBe(120_000);
  });

  it("reads only the env object it is given, not process.env", () => {
    process.env.GEMINI_API_KEY = "from-process-env";
    process.env.GEMINI_MODEL = "from-process-env";
    try {
      expect(readChainConfig({}).unconfigured).toContain("gemini");
    } finally {
      delete process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_MODEL;
    }
  });
});

// ---------------------------------------------------------------------------
// E10: the real OpenAI client, but with a fake fetch.
// ---------------------------------------------------------------------------

const KEY = "sk-test-SECRET-1234567890";
const cfg: ProviderConfig = { name: "gemini", baseURL: "https://example.test/v1/", apiKey: KEY, model: "m-1" };
const request = { messages: [{ role: "user" as const, content: "hi" }], maxTokens: 123 };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fetch that never answers, and rejects like a real fetch when its signal is aborted. */
function hangingFetch(): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
}

async function failureOf(promise: Promise<unknown>): Promise<ProviderCallError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderCallError);
    return error as ProviderCallError;
  }
  throw new Error("expected the call to fail");
}

describe("createOpenAiClientFactory (E10)", () => {
  it("sends the documented request and returns the message content", async () => {
    const calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return json(200, { choices: [{ message: { content: '{"questions":[]}' } }] });
    };
    const client = createOpenAiClientFactory({ fetch: fakeFetch })(cfg, 5_000);
    expect(await client.complete(request, new AbortController().signal)).toBe('{"questions":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://example.test/v1/chat/completions");
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(calls[0]?.body).toMatchObject({
      model: "m-1",
      messages: request.messages,
      response_format: { type: "json_object" },
      temperature: 0.2,
      max_tokens: 123,
    });
  });

  it("maps 429 to an http error with status 429, makes one request only, and drops the SDK message", async () => {
    let requests = 0;
    const fakeFetch: typeof fetch = async () => {
      requests += 1;
      return json(429, { error: { message: `rate limited for ${KEY}` } });
    };
    const client = createOpenAiClientFactory({ fetch: fakeFetch })(cfg, 5_000);
    const error = await failureOf(client.complete(request, new AbortController().signal));
    expect(error.kind).toBe("http");
    expect(error.status).toBe(429);
    expect(requests).toBe(1); // maxRetries: 0
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("rate limited");
  });

  it("returns null for a reply with no content", async () => {
    const fakeFetch: typeof fetch = async () => json(200, { choices: [{ message: { content: null } }] });
    const client = createOpenAiClientFactory({ fetch: fakeFetch })(cfg, 5_000);
    expect(await client.complete(request, new AbortController().signal)).toBeNull();
    const none: typeof fetch = async () => json(200, { choices: [] });
    expect(await createOpenAiClientFactory({ fetch: none })(cfg, 5_000).complete(request, new AbortController().signal)).toBeNull();
  });

  it("maps a hang to `timeout` when the SDK timeout runs out", async () => {
    const client = createOpenAiClientFactory({ fetch: hangingFetch() })(cfg, 40);
    expect((await failureOf(client.complete(request, new AbortController().signal))).kind).toBe("timeout");
  });

  it("maps a hang to `timeout` when the caller aborts", async () => {
    const client = createOpenAiClientFactory({ fetch: hangingFetch() })(cfg, 5_000);
    const controller = new AbortController();
    const pending = client.complete(request, controller.signal);
    setTimeout(() => controller.abort(), 20);
    expect((await failureOf(pending)).kind).toBe("timeout");
  });

  it("maps a network failure to `network` without the cause text", async () => {
    const fakeFetch: typeof fetch = async () => {
      throw new TypeError(`connect ECONNREFUSED for ${KEY}`);
    };
    const client = createOpenAiClientFactory({ fetch: fakeFetch })(cfg, 5_000);
    const error = await failureOf(client.complete(request, new AbortController().signal));
    expect(error.kind).toBe("network");
    expect(error.message).not.toContain(KEY);
  });
});
