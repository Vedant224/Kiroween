// The chain config of the hosted API (Task 8, D3 decided by Vedant Nov 30): the same providers as `readChainConfig`,
// but with shorter default time limits (10 s per provider, 20 s per chain) so a request fits the Netlify function time limit. Env can change them, capped at 15 s and 24 s.
import { readChainConfig } from "./providers.js";
import type { ChainConfig, Env } from "./providers.js";

export const HOSTED_TIMEOUTS = { providerDefault: 10_000, providerMax: 15_000, chainDefault: 20_000, chainMax: 24_000 } as const;

// The same digit-and-range test as `readTimeout` in providers.ts (it cannot tell "unset" from "set to the CLI default").
const PROVIDER_RANGE = { min: 1_000, max: 60_000 } as const;
const CHAIN_RANGE = { min: 1_000, max: 120_000 } as const;

/** A whole number written in digits inside the range gives `min(value, max)`; anything else gives the default. */
function hostedTimeout(value: string | undefined, range: { min: number; max: number }, fallback: number, ceiling: number): number {
  const text = value?.trim();
  if (text === undefined || !/^\d+$/.test(text)) return fallback;
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < range.min || n > range.max) return fallback;
  return Math.min(n, ceiling);
}

/** Provider settings from `readChainConfig(env)` with hosted time limits. Never throws. */
export function hostedChainConfig(env: Env): ChainConfig {
  const config = readChainConfig(env);
  return {
    ...config,
    providerTimeoutMs: hostedTimeout(env.AI_PROVIDER_TIMEOUT_MS, PROVIDER_RANGE, HOSTED_TIMEOUTS.providerDefault, HOSTED_TIMEOUTS.providerMax),
    chainTimeoutMs: hostedTimeout(env.AI_CHAIN_TIMEOUT_MS, CHAIN_RANGE, HOSTED_TIMEOUTS.chainDefault, HOSTED_TIMEOUTS.chainMax),
  };
}
