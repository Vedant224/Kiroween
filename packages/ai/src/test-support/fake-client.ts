// Test helper (not part of the build): a scripted fake chat client, fast-check generators for chain scripts,
// and a helper that runs a chain under fake timers. Nothing here touches the network.
import fc from "fast-check";
import { vi } from "vitest";
import type { Checked } from "@seance/core";
import { ProviderCallError, PROVIDER_NAMES } from "../providers.js";
import type { ChatRequest, ClientFactory, Env, ProviderName } from "../providers.js";

export type ScriptKind =
  | "success"
  | "timeout" // never answers
  | "network"
  | "http-429"
  | "http-500"
  | "empty"
  | "bad-json"
  | "zod-fail"
  | "oversize"
  | "semantic-fail"
  | "missing-config";

export interface Script {
  kind: ScriptKind;
  delayMs: number; // how long the fake takes before it answers
}
export type Scripts = Record<ProviderName, Script>;
/** One script per model of each provider (added Nov 29: multiple models). `missing-config` alone (one entry) means the provider has no key. */
export type MultiScripts = Record<ProviderName, Script[]>;
/** What the helpers accept: one model per provider (a Script) or several (a Script[]). */
export type ScriptsLike = Record<ProviderName, Script | Script[]>;

/** The scripts of one provider as a list: a single Script is one model. */
function scriptList(scripts: ScriptsLike, name: ProviderName): Script[] {
  const value = scripts[name];
  return Array.isArray(value) ? value : [value];
}

/** The model names `envFor` puts in the env: `test-model-<provider>` for one script, `<provider>-m<i>` for a list. */
export function modelNames(scripts: ScriptsLike, name: ProviderName): string[] {
  const value = scripts[name];
  return Array.isArray(value) ? value.map((_script, i) => `${name}-m${i}`) : [`test-model-${name}`];
}

function isMissing(scripts: ScriptsLike, name: ProviderName): boolean {
  return scriptList(scripts, name)[0]?.kind === "missing-config";
}

/** The reply texts for the three kinds that depend on what the caller checks. */
export interface Contents {
  success: string;
  zodFail: string;
  semanticFail: string;
}

/** Contents for a tiny check (`simpleCheck`), used by the runChain tests. */
export const SIMPLE_CONTENTS: Contents = {
  success: '{"ok":true}',
  zodFail: '{"unexpected":1}',
  semanticFail: '{"ok":false}',
};

export function simpleCheck(json: unknown): Checked<true> {
  const value = json as { ok?: unknown };
  if (value.ok === true) return { ok: true, value: true };
  return { ok: false, reason: value.ok === false ? "semantic" : "invalid" };
}

export const OVERSIZE_CONTENT = "x".repeat(70_000);

export function contentFor(kind: ScriptKind, contents: Contents): string {
  switch (kind) {
    case "success":
      return contents.success;
    case "empty":
      return "   ";
    case "bad-json":
      return "this is not json {";
    case "zod-fail":
      return contents.zodFail;
    case "oversize":
      return OVERSIZE_CONTENT;
    case "semantic-fail":
      return contents.semanticFail;
    default:
      return "";
  }
}

export interface FakeCall {
  provider: ProviderName;
  model: string;
  at: number; // Date.now() when the client was asked
  timeoutMs: number;
}

export interface FakeOptions {
  /** A client that ignores the AbortSignal, to prove the race still ends the wait. */
  ignoreSignal?: boolean;
  calls?: FakeCall[];
  /** Every request a client received, in order (so tests can check what was sent). */
  requests?: ChatRequest[];
}

/** A client factory that behaves as each provider's script says. Errors carry the API key in their message on purpose. */
export function fakeFactory(scripts: ScriptsLike, contents: Contents, options: FakeOptions = {}): ClientFactory {
  return (cfg, timeoutMs) => {
    options.calls?.push({ provider: cfg.name, model: cfg.model, at: Date.now(), timeoutMs });
    const list = scriptList(scripts, cfg.name);
    const script = list[Math.max(0, modelNames(scripts, cfg.name).indexOf(cfg.model))] ?? list[0] ?? { kind: "network", delayMs: 0 };
    return {
      complete(req, signal) {
        options.requests?.push(req);
        return new Promise<string | null>((resolve, reject) => {
          if (script.kind === "timeout") {
            if (!options.ignoreSignal) signal.addEventListener("abort", () => reject(new ProviderCallError("timeout")));
            return; // hangs
          }
          const timer = setTimeout(() => {
            if (script.kind === "network") return reject(new Error(`connect ECONNREFUSED using key ${cfg.apiKey}`));
            if (script.kind === "http-429") return reject(new ProviderCallError("http", 429));
            if (script.kind === "http-500") return reject(new ProviderCallError("http", 500));
            resolve(contentFor(script.kind, contents));
          }, script.delayMs);
          if (!options.ignoreSignal) {
            signal.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(new ProviderCallError("timeout"));
            });
          }
        });
      },
    };
  };
}

/** An env where every provider except the `missing-config` ones is configured. */
export function envFor(scripts: ScriptsLike, extra: Env = {}, keys: Partial<Record<ProviderName, string>> = {}): Env {
  const env: Record<string, string | undefined> = { ...extra };
  for (const name of PROVIDER_NAMES) {
    if (isMissing(scripts, name)) continue;
    const prefix = name.toUpperCase();
    env[`${prefix}_API_KEY`] = keys[name] ?? `test-key-${name}`;
    env[`${prefix}_MODEL`] = modelNames(scripts, name).join(",");
  }
  return env;
}

const SCRIPT_KINDS: ScriptKind[] = [
  "success",
  "timeout",
  "network",
  "http-429",
  "http-500",
  "empty",
  "bad-json",
  "zod-fail",
  "oversize",
  "semantic-fail",
  "missing-config",
];

export const arbScript: fc.Arbitrary<Script> = fc.record({
  kind: fc.constantFrom(...SCRIPT_KINDS),
  delayMs: fc.integer({ min: 0, max: 10_000 }),
});

export const arbScripts: fc.Arbitrary<Scripts> = fc.record({
  gemini: arbScript,
  nvidia: arbScript,
  openrouter: arbScript,
});

/** A script that is never `missing-config`: the models of a configured provider. */
const arbModelScript: fc.Arbitrary<Script> = fc.record({
  kind: fc.constantFrom(...SCRIPT_KINDS.filter((kind) => kind !== "missing-config")),
  delayMs: fc.integer({ min: 0, max: 10_000 }),
});

/** A provider is either missing (one `missing-config` script) or has 1-3 models (added Nov 29: multiple models). */
const arbProviderScripts: fc.Arbitrary<Script[]> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<Script[]>([{ kind: "missing-config", delayMs: 0 }]) },
  { weight: 4, arbitrary: fc.array(arbModelScript, { minLength: 1, maxLength: 3 }) },
);

export const arbMultiScripts: fc.Arbitrary<MultiScripts> = fc.record({
  gemini: arbProviderScripts,
  nvidia: arbProviderScripts,
  openrouter: arbProviderScripts,
});

/** Provider and chain timeouts in ms: provider 1 000..10 000, chain 1 000..30 000 (both inside the allowed range). */
export const arbTimeouts = fc.record({
  providerMs: fc.integer({ min: 1_000, max: 10_000 }),
  chainMs: fc.integer({ min: 1_000, max: 30_000 }),
});

export function timeoutEnv(t: { providerMs: number; chainMs: number }): Env {
  return { AI_PROVIDER_TIMEOUT_MS: String(t.providerMs), AI_CHAIN_TIMEOUT_MS: String(t.chainMs) };
}

/** Runs a promise under fake timers: moves the clock until it settles and reports how much fake time passed. */
export async function settle<T>(promise: Promise<T>): Promise<{ result: T; elapsedMs: number }> {
  const start = Date.now();
  let finishedAt = start;
  const tracked = promise.then((result) => {
    finishedAt = Date.now();
    return result;
  });
  const clock = vi.runAllTimersAsync(); // also fires leftover timers of clients that ignore the signal
  const result = await tracked;
  await clock;
  return { result, elapsedMs: finishedAt - start };
}

/** What a correct chain does for these scripts: the outcome of each attempt (the reference model for P2-P4). */
export interface Expected {
  provider: ProviderName;
  model: string;
  outcome: "ok" | "timeout" | "network" | "http" | "empty" | "not-json" | "oversize" | "invalid" | "semantic" | "no-time";
  ms: number;
  status?: number;
}

const OUTCOME_OF: Partial<Record<ScriptKind, Expected["outcome"]>> = {
  success: "ok",
  network: "network",
  "http-429": "http",
  "http-500": "http",
  empty: "empty",
  "bad-json": "not-json",
  "zod-fail": "invalid",
  oversize: "oversize",
  "semantic-fail": "semantic",
};

/** Plays the scripts on paper, following the spec: budget = min(provider, chain - elapsed); a tie is a timeout. */
export function expectedAttempts(scripts: ScriptsLike, t: { providerMs: number; chainMs: number }): Expected[] {
  const result: Expected[] = [];
  let elapsed = 0;
  let stopped = false;
  for (const name of PROVIDER_NAMES) {
    if (isMissing(scripts, name)) continue;
    const models = modelNames(scripts, name);
    for (const [i, script] of scriptList(scripts, name).entries()) {
      const model = models[i] ?? "";
      const remaining = t.chainMs - elapsed;
      if (stopped || remaining < 500) {
        stopped = true;
        result.push({ provider: name, model, outcome: "no-time", ms: 0 });
        continue;
      }
      const budget = Math.min(t.providerMs, remaining);
      if (script.kind === "timeout" || script.delayMs >= budget) {
        result.push({ provider: name, model, outcome: "timeout", ms: budget });
        elapsed += budget;
        continue;
      }
      const outcome = OUTCOME_OF[script.kind] ?? "network";
      const entry: Expected = { provider: name, model, outcome, ms: script.delayMs };
      if (script.kind === "http-429") entry.status = 429;
      if (script.kind === "http-500") entry.status = 500;
      result.push(entry);
      elapsed += script.delayMs;
      if (outcome === "ok") return result;
    }
  }
  return result;
}
