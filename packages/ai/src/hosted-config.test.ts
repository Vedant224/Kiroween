// Tests for hosted-config.ts: example E4 and property P6. No network, no real process.env.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { hostedChainConfig } from "./hosted-config.js";
import { readChainConfig } from "./providers.js";

const KEYS = { GEMINI_API_KEY: "g", GEMINI_MODEL: "m1, m2", NVIDIA_API_KEY: "n", NVIDIA_MODEL: "m3" };

describe("hostedChainConfig (E4)", () => {
  it("uses 10 s and 20 s by default", () => {
    const config = hostedChainConfig({});
    expect(config.providerTimeoutMs).toBe(10_000);
    expect(config.chainTimeoutMs).toBe(20_000);
  });

  it("lets the env lower the provider limit but not raise it above 15 s", () => {
    expect(hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: "5000" }).providerTimeoutMs).toBe(5_000);
    expect(hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: " 5000 " }).providerTimeoutMs).toBe(5_000);
    expect(hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: "60000" }).providerTimeoutMs).toBe(15_000);
  });

  it("uses the default for an invalid or out-of-range value", () => {
    for (const bad of ["60001", "999", "abc", " ", "", "1e4", "-5000", "5000.5", "99999999999999999999"]) {
      expect(hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: bad }).providerTimeoutMs).toBe(10_000);
    }
  });

  it("limits the chain timeout to 24 s", () => {
    expect(hostedChainConfig({ AI_CHAIN_TIMEOUT_MS: "120000" }).chainTimeoutMs).toBe(24_000);
    expect(hostedChainConfig({ AI_CHAIN_TIMEOUT_MS: "18000" }).chainTimeoutMs).toBe(18_000);
    expect(hostedChainConfig({ AI_CHAIN_TIMEOUT_MS: "120001" }).chainTimeoutMs).toBe(20_000);
  });

  it("keeps the providers of readChainConfig", () => {
    const config = hostedChainConfig(KEYS);
    expect(config.providers.map((p) => `${p.name}:${p.model}`)).toEqual(["gemini:m1", "gemini:m2", "nvidia:m3"]);
    expect(config.unconfigured).toEqual(["openrouter"]);
  });
});

describe("P6: hostedChainConfig properties", () => {
  const arbValue = fc.oneof(fc.string({ maxLength: 12 }), fc.constant(undefined), fc.integer({ min: 0, max: 200_000 }).map(String));

  it("stays inside the hosted maximums and keeps the providers", () => {
    fc.assert(
      fc.property(arbValue, arbValue, (provider, chain) => {
        const env = { ...KEYS, AI_PROVIDER_TIMEOUT_MS: provider, AI_CHAIN_TIMEOUT_MS: chain };
        const config = hostedChainConfig(env);
        const base = readChainConfig(env);
        expect(config.providerTimeoutMs).toBeGreaterThanOrEqual(1_000);
        expect(config.providerTimeoutMs).toBeLessThanOrEqual(15_000);
        expect(config.chainTimeoutMs).toBeGreaterThanOrEqual(1_000);
        expect(config.chainTimeoutMs).toBeLessThanOrEqual(24_000);
        expect(config.providers).toEqual(base.providers);
        expect(config.unconfigured).toEqual(base.unconfigured);
      }),
      { numRuns: 300 },
    );
  });

  it("an integer in range is min(value, max); any other string is the default", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1_000, max: 60_000 }), fc.integer({ min: 1_000, max: 120_000 }), (p, c) => {
        const config = hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: String(p), AI_CHAIN_TIMEOUT_MS: String(c) });
        expect(config.providerTimeoutMs).toBe(Math.min(p, 15_000));
        expect(config.chainTimeoutMs).toBe(Math.min(c, 24_000));
      }),
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (text) => {
        const trimmed = text.trim();
        const inRange = /^\d+$/.test(trimmed) && Number(trimmed) >= 1_000 && Number(trimmed) <= 60_000;
        if (inRange) return;
        expect(hostedChainConfig({ AI_PROVIDER_TIMEOUT_MS: text }).providerTimeoutMs).toBe(10_000);
      }),
    );
  });
});
