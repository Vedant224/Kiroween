// Tests for chain.ts: examples E2, E5, E6 plus properties P3, P4, P5 on runChain. Fake client and fake timers only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { runChain } from "./chain.js";
import type { ChainDeps } from "./chain.js";
import { createOpenAiClientFactory, PROVIDER_NAMES, readChainConfig } from "./providers.js";
import type { ChainConfig, ChatRequest } from "./providers.js";
import {
  arbMultiScripts,
  arbTimeouts,
  envFor,
  expectedAttempts,
  fakeFactory,
  OVERSIZE_CONTENT,
  settle,
  SIMPLE_CONTENTS,
  simpleCheck,
  timeoutEnv,
} from "./test-support/fake-client.js";
import type { FakeCall, Script, Scripts } from "./test-support/fake-client.js";

const req: ChatRequest = { messages: [{ role: "user", content: "hi" }], maxTokens: 100 };

const ok = (delayMs = 0): Script => ({ kind: "success", delayMs });
const hang: Script = { kind: "timeout", delayMs: 0 };
// Arguments follow the chain order (changed Nov 29 after live test): Gemini, NVIDIA, OpenRouter.
function scriptsOf(gemini: Script, nvidia: Script, openrouter: Script): Scripts {
  return { gemini, nvidia, openrouter };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("runChain examples", () => {
  it("E2: Gemini hangs, times out at 15 000 ms, NVIDIA serves", async () => {
    const scripts = scriptsOf(hang, ok(100), ok());
    const deps: ChainDeps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) };
    const { result, elapsedMs } = await settle(runChain(req, simpleCheck, deps));
    expect(result).toEqual({
      ok: true,
      value: true,
      servedBy: "nvidia",
      model: "test-model-nvidia",
      attempts: [
        { provider: "gemini", model: "test-model-gemini", outcome: "timeout", ms: 15_000 },
        { provider: "nvidia", model: "test-model-nvidia", outcome: "ok", ms: 100 },
      ],
    });
    expect(elapsedMs).toBe(15_100);
  });

  it("E5: with the defaults, two hangs use the whole 30 000 ms chain and OpenRouter gets `no-time`", async () => {
    const scripts = scriptsOf(hang, hang, hang);
    const calls: FakeCall[] = [];
    const deps: ChainDeps = {
      config: readChainConfig(envFor(scripts)),
      clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { calls }),
    };
    const { result, elapsedMs } = await settle(runChain(req, simpleCheck, deps));
    expect(result.ok).toBe(false);
    expect(result.attempts).toEqual([
      { provider: "gemini", model: "test-model-gemini", outcome: "timeout", ms: 15_000 },
      { provider: "nvidia", model: "test-model-nvidia", outcome: "timeout", ms: 15_000 },
      { provider: "openrouter", model: "test-model-openrouter", outcome: "no-time", ms: 0 },
    ]);
    expect(calls.map((c) => [c.provider, c.timeoutMs])).toEqual([["gemini", 15_000], ["nvidia", 15_000]]);
    expect(elapsedMs).toBe(30_000);
  });

  it("E5: with a 36 000 ms chain, OpenRouter gets the last 6 000 ms", async () => {
    const scripts = scriptsOf(hang, hang, hang);
    const calls: FakeCall[] = [];
    const config = readChainConfig(envFor(scripts, { AI_CHAIN_TIMEOUT_MS: "36000" }));
    const { result, elapsedMs } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { calls }) }));
    expect(result.attempts).toEqual([
      { provider: "gemini", model: "test-model-gemini", outcome: "timeout", ms: 15_000 },
      { provider: "nvidia", model: "test-model-nvidia", outcome: "timeout", ms: 15_000 },
      { provider: "openrouter", model: "test-model-openrouter", outcome: "timeout", ms: 6_000 },
    ]);
    expect(calls.map((c) => [c.provider, c.timeoutMs])).toEqual([["gemini", 15_000], ["nvidia", 15_000], ["openrouter", 6_000]]);
    expect(elapsedMs).toBe(36_000);
  });

  it("marks every provider `no-time` when less than 500 ms of the chain remain", async () => {
    // Gemini answers at 9 600 ms of a 10 000 ms chain (provider limit 10 000): only 400 ms are left.
    const scripts = scriptsOf({ kind: "empty", delayMs: 9_600 }, ok(), ok());
    const config = readChainConfig(envFor(scripts, { AI_PROVIDER_TIMEOUT_MS: "10000", AI_CHAIN_TIMEOUT_MS: "10000" }));
    const calls: FakeCall[] = [];
    const { result } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { calls }) }));
    expect(result.attempts).toEqual([
      { provider: "gemini", model: "test-model-gemini", outcome: "empty", ms: 9_600 },
      { provider: "nvidia", model: "test-model-nvidia", outcome: "no-time", ms: 0 },
      { provider: "openrouter", model: "test-model-openrouter", outcome: "no-time", ms: 0 },
    ]);
    expect(calls.map((c) => c.provider)).toEqual(["gemini"]);
  });

  it("E6: oversize content is recorded without JSON.parse or the check", async () => {
    const scripts = scriptsOf({ kind: "oversize", delayMs: 0 }, ok(), ok());
    const check = vi.fn(simpleCheck);
    const parse = vi.spyOn(JSON, "parse");
    try {
      const deps: ChainDeps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) };
      const { result } = await settle(runChain(req, check, deps));
      expect(result.attempts[0]).toEqual({ provider: "gemini", model: "test-model-gemini", outcome: "oversize", ms: 0 });
      expect(result.ok && result.servedBy).toBe("nvidia");
      expect(check).toHaveBeenCalledTimes(1); // only for NVIDIA's reply
      const parsedBigText = parse.mock.calls.some(([text]) => text === OVERSIZE_CONTENT);
      expect(parsedBigText).toBe(false);
    } finally {
      parse.mockRestore();
    }
  });

  it("counts a reply of many multi-byte characters as oversize by its UTF-8 size", async () => {
    // 30 000 characters of 3 bytes each = 90 000 bytes, but only 30 000 UTF-16 units.
    const big = JSON.stringify({ ok: true, pad: "日".repeat(30_000) });
    const scripts = scriptsOf(ok(), ok(), ok());
    const contents = { ...SIMPLE_CONTENTS, success: big };
    const deps: ChainDeps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, contents) };
    const { result } = await settle(runChain(req, simpleCheck, deps));
    expect(result.ok).toBe(false);
    expect(result.attempts.map((a) => a.outcome)).toEqual(["oversize", "oversize", "oversize"]);
  });

  it("records the HTTP status and moves on after 429, bad JSON and a semantic failure", async () => {
    const scripts = scriptsOf({ kind: "http-429", delayMs: 5 }, { kind: "bad-json", delayMs: 5 }, { kind: "semantic-fail", delayMs: 5 });
    const deps: ChainDeps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) };
    const { result } = await settle(runChain(req, simpleCheck, deps));
    expect(result).toEqual({
      ok: false,
      attempts: [
        { provider: "gemini", model: "test-model-gemini", outcome: "http", ms: 5, status: 429 },
        { provider: "nvidia", model: "test-model-nvidia", outcome: "not-json", ms: 5 },
        { provider: "openrouter", model: "test-model-openrouter", outcome: "semantic", ms: 5 },
      ],
    });
  });

  it("a reply at exactly the budget is a timeout (a tie goes to the timeout); one millisecond earlier is served", async () => {
    const tie = scriptsOf(ok(15_000), ok(100), ok());
    const tieDeps: ChainDeps = { config: readChainConfig(envFor(tie)), clientFactory: fakeFactory(tie, SIMPLE_CONTENTS) };
    const tied = await settle(runChain(req, simpleCheck, tieDeps));
    expect(tied.result.ok && tied.result.servedBy).toBe("nvidia");
    expect(tied.result.attempts[0]).toEqual({ provider: "gemini", model: "test-model-gemini", outcome: "timeout", ms: 15_000 });

    const early = scriptsOf(ok(14_999), ok(100), ok());
    const earlyDeps: ChainDeps = { config: readChainConfig(envFor(early)), clientFactory: fakeFactory(early, SIMPLE_CONTENTS) };
    const served = await settle(runChain(req, simpleCheck, earlyDeps));
    expect(served.result.ok && served.result.servedBy).toBe("gemini");
    expect(served.result.attempts).toEqual([{ provider: "gemini", model: "test-model-gemini", outcome: "ok", ms: 14_999 }]);
  });

  it("uses the default timeouts when a hand-made config has a zero, negative, NaN or infinite one (changed after review)", async () => {
    const scripts = scriptsOf(hang, hang, hang);
    const base = readChainConfig(envFor(scripts));
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const config: ChainConfig = { ...base, providerTimeoutMs: bad, chainTimeoutMs: bad };
      const { result } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
      expect(result.attempts).toEqual([
        { provider: "gemini", model: "test-model-gemini", outcome: "timeout", ms: 15_000 },
        { provider: "nvidia", model: "test-model-nvidia", outcome: "timeout", ms: 15_000 },
        { provider: "openrouter", model: "test-model-openrouter", outcome: "no-time", ms: 0 },
      ]);
    }
    // Only one bad value: the other one is kept.
    const config: ChainConfig = { ...base, providerTimeoutMs: Number.NaN, chainTimeoutMs: 20_000 };
    const { result } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
    expect(result.attempts.map((a) => [a.outcome, a.ms])).toEqual([["timeout", 15_000], ["timeout", 5_000], ["no-time", 0]]);
  });

  it("returns no attempts when nothing is configured", async () => {
    const result = await runChain(req, simpleCheck, { config: readChainConfig({}) });
    expect(result).toEqual({ ok: false, attempts: [] });
  });

  it("does not throw when the factory, the client or the check throws", async () => {
    const scripts = scriptsOf(ok(), ok(), ok());
    const config = readChainConfig(envFor(scripts));
    const throwingFactory = () => {
      throw new Error("factory exploded");
    };
    const syncThrow = () => ({
      complete: () => {
        throw new Error("sync boom");
      },
    });
    const a = await runChain(req, simpleCheck, { config, clientFactory: throwingFactory });
    expect(a.attempts.map((x) => x.outcome)).toEqual(["network", "network", "network"]);
    const b = await runChain(req, simpleCheck, { config, clientFactory: syncThrow });
    expect(b.attempts.map((x) => x.outcome)).toEqual(["network", "network", "network"]);
    const badCheck = () => {
      throw new Error("check exploded");
    };
    const c = await settle(runChain(req, badCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
    expect(c.result.attempts.map((x) => x.outcome)).toEqual(["invalid", "invalid", "invalid"]);
  });

  it("treats a client that returns null or a non-string as `empty`", async () => {
    const config = readChainConfig(envFor(scriptsOf(ok(), ok(), ok())));
    const answers: unknown[] = [null, 42, undefined];
    let n = 0;
    const clientFactory = () => ({ complete: async () => answers[n++] as string | null });
    const result = await runChain(req, simpleCheck, { config, clientFactory });
    expect(result.attempts.map((a) => a.outcome)).toEqual(["empty", "empty", "empty"]);
  });
});

// Several models per provider (added Nov 29: multiple models). Models are named `<provider>-m<i>` by the test helpers.
describe("runChain with several models per provider", () => {
  const multi = (gemini: Script[], nvidia: Script[], openrouter: Script[]) => ({ gemini, nvidia, openrouter });
  const missing: Script[] = [{ kind: "missing-config", delayMs: 0 }];
  const rateLimited: Script = { kind: "http-429", delayMs: 5 };

  it("E14: Gemini model A returns 429, model B succeeds: servedBy gemini, model B, two attempts, B gets the full budget", async () => {
    const scripts = multi([rateLimited, ok(100)], [ok()], [ok()]);
    const calls: FakeCall[] = [];
    const deps: ChainDeps = { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { calls }) };
    const { result } = await settle(runChain(req, simpleCheck, deps));
    expect(result).toEqual({
      ok: true,
      value: true,
      servedBy: "gemini",
      model: "gemini-m1",
      attempts: [
        { provider: "gemini", model: "gemini-m0", outcome: "http", ms: 5, status: 429 },
        { provider: "gemini", model: "gemini-m1", outcome: "ok", ms: 100 },
      ],
    });
    expect(calls.map((c) => [c.model, c.timeoutMs])).toEqual([["gemini-m0", 15_000], ["gemini-m1", 15_000]]);
  });

  it("tries every model of Gemini, then NVIDIA, then OpenRouter, each once, and reports the model that served", async () => {
    const bad: Script = { kind: "bad-json", delayMs: 1 };
    const scripts = multi([bad, bad], [bad], [bad, ok(7)]); // Gemini x2, NVIDIA x1, OpenRouter x2
    const { result } = await settle(runChain(req, simpleCheck, { config: readChainConfig(envFor(scripts)), clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
    expect(result.attempts.map((a) => `${a.model}:${a.outcome}`)).toEqual([
      "gemini-m0:not-json",
      "gemini-m1:not-json",
      "nvidia-m0:not-json",
      "openrouter-m0:not-json",
      "openrouter-m1:ok",
    ]);
    expect(result.ok && [result.servedBy, result.model]).toEqual(["openrouter", "openrouter-m1"]);
  });

  it("gives each model its own budget: two hanging models use 15 000 ms each, the third gets the last 6 000 ms of a 36 000 ms chain", async () => {
    const scripts = multi([hang, hang, hang], missing, missing);
    const config = readChainConfig(envFor(scripts, { AI_CHAIN_TIMEOUT_MS: "36000" }));
    const { result, elapsedMs } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
    expect(result.attempts.map((a) => [a.model, a.outcome, a.ms])).toEqual([
      ["gemini-m0", "timeout", 15_000],
      ["gemini-m1", "timeout", 15_000],
      ["gemini-m2", "timeout", 6_000],
    ]);
    expect(elapsedMs).toBe(36_000);
  });

  it("marks the models that do not fit in the chain time as `no-time`, with their model names, and calls none of them", async () => {
    const scripts = multi([hang, hang, hang], missing, [ok()]);
    const calls: FakeCall[] = [];
    const config = readChainConfig(envFor(scripts)); // the default 30 000 ms chain: two hangs of 15 000 ms use it all
    const { result } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { calls }) }));
    expect(result.attempts.map((a) => [a.provider, a.model, a.outcome])).toEqual([
      ["gemini", "gemini-m0", "timeout"],
      ["gemini", "gemini-m1", "timeout"],
      ["gemini", "gemini-m2", "no-time"],
      ["openrouter", "openrouter-m0", "no-time"],
    ]);
    expect(calls.map((c) => c.model)).toEqual(["gemini-m0", "gemini-m1"]);
  });

  it("never puts the API key into the result, also when the model fails with an error that contains it", async () => {
    const scripts = multi([{ kind: "network", delayMs: 1 }, rateLimited], missing, missing);
    const key = "AIza-very-secret-key-1234567890";
    const config = readChainConfig(envFor(scripts, {}, { gemini: key }));
    const { result } = await settle(runChain(req, simpleCheck, { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) }));
    expect(result.attempts).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain(key);
  });
});

// Real timers and the real `openai` client with a fetch that never answers: the SDK timeout, our abort and our race
// all fire at the same moment, and the chain must report one `timeout` for it (changed after review).
describe("runChain with the real openai client", () => {
  const provider = { name: "gemini" as const, baseURL: "https://example.test/v1/", apiKey: "sk-test-1234567890", model: "m-1" };
  const config: ChainConfig = { providers: [provider], unconfigured: ["nvidia", "openrouter"], providerTimeoutMs: 80, chainTimeoutMs: 2_000 };

  beforeEach(() => {
    vi.useRealTimers();
  });

  it("a fetch that listens to the abort signal gives one `timeout` at the budget", async () => {
    const fetchThatListens: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const result = await runChain(req, simpleCheck, { config, clientFactory: createOpenAiClientFactory({ fetch: fetchThatListens }) });
    expect(result.ok).toBe(false);
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]?.outcome).toBe("timeout");
    expect(result.attempts[0]?.ms).toBeGreaterThanOrEqual(50);
    expect(result.attempts[0]?.ms).toBeLessThan(1_000);
  });

  it("a fetch that ignores the abort signal still ends at the budget, because of the race", async () => {
    const fetchThatIgnores: typeof fetch = () => new Promise<Response>(() => undefined);
    const result = await runChain(req, simpleCheck, { config, clientFactory: createOpenAiClientFactory({ fetch: fetchThatIgnores }) });
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]?.outcome).toBe("timeout");
    expect(result.attempts[0]?.ms).toBeLessThan(1_000);
  });
});

describe("runChain properties", () => {
  it("P3: attempts follow provider-then-model order, once each, none after the winner, none unconfigured, outcomes match the scripts (1-3 models per provider)", async () => {
    await fc.assert(
      fc.asyncProperty(arbMultiScripts, arbTimeouts, async (scripts, t) => {
        const config = readChainConfig(envFor(scripts, timeoutEnv(t)));
        const deps: ChainDeps = { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) };
        const { result } = await settle(runChain(req, simpleCheck, deps));
        expect(result.attempts).toEqual(expectedAttempts(scripts, t));
        // Every (provider, model) pair at most once, in the order of the config: all models of Gemini, then NVIDIA, then OpenRouter.
        const pairs = result.attempts.map((a) => `${a.provider}/${a.model}`);
        expect(new Set(pairs).size).toBe(pairs.length);
        expect(pairs).toEqual(config.providers.map((p) => `${p.name}/${p.model}`).slice(0, pairs.length));
        const order = result.attempts.map((a) => PROVIDER_NAMES.indexOf(a.provider));
        expect(order).toEqual([...order].sort((a, b) => a - b));
        const winner = result.attempts.findIndex((a) => a.outcome === "ok");
        if (winner !== -1) expect(winner).toBe(result.attempts.length - 1);
        expect(result.ok).toBe(winner !== -1);
        if (result.ok) expect(result.model).toBe(result.attempts[winner]?.model);
        if (!result.ok) expect(pairs.length).toBe(config.providers.length);
      }),
      { numRuns: 100 },
    );
  });

  it("P4: the chain ends within its timeout and each attempt within the provider timeout, even with 1-3 models per provider and clients that ignore the signal", async () => {
    for (const ignoreSignal of [false, true]) {
      await fc.assert(
        fc.asyncProperty(arbMultiScripts, arbTimeouts, async (scripts, t) => {
          const config = readChainConfig(envFor(scripts, timeoutEnv(t)));
          const deps: ChainDeps = { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS, { ignoreSignal }) };
          const { result, elapsedMs } = await settle(runChain(req, simpleCheck, deps));
          expect(elapsedMs).toBeLessThanOrEqual(t.chainMs);
          expect(result.attempts.reduce((sum, a) => sum + a.ms, 0)).toBeLessThanOrEqual(t.chainMs);
          for (const attempt of result.attempts) expect(attempt.ms).toBeLessThanOrEqual(t.providerMs);
          expect(result.attempts).toEqual(expectedAttempts(scripts, t));
        }),
        { numRuns: 100 },
      );
    }
  });

  it("P5: an API key that appears in client error messages never appears in the result (multi-model path)", async () => {
    const arbKey = fc.string({ unit: "grapheme-ascii", minLength: 20, maxLength: 40 }).filter((s) => s.trim() === s);
    await fc.assert(
      fc.asyncProperty(arbMultiScripts, arbKey, arbKey, arbKey, async (scripts, k1, k2, k3) => {
        const keys = { gemini: k1, openrouter: k2, nvidia: k3 };
        const config = readChainConfig(envFor(scripts, {}, keys));
        const deps: ChainDeps = { config, clientFactory: fakeFactory(scripts, SIMPLE_CONTENTS) };
        // If runChain threw, the test would fail here; a thrown error is also a leak risk.
        const { result } = await settle(runChain(req, simpleCheck, deps));
        const text = JSON.stringify(result);
        for (const key of [k1, k2, k3]) expect(text.includes(key)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});
