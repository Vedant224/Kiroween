// The provider chain: try every model of Gemini, then of NVIDIA, then of OpenRouter, with a time budget for each call
// and for the whole chain. The first (provider, model) pair whose reply passes the checks wins. It never throws and never records keys, prompts or replies.
import { AI_LIMITS, extractJson } from "@seance/core";
import type { Checked } from "@seance/core";
import { createOpenAiClientFactory, DEFAULT_CHAIN_TIMEOUT_MS, DEFAULT_PROVIDER_TIMEOUT_MS, ProviderCallError } from "./providers.js";
import type { ChainConfig, ChatClient, ChatRequest, ClientFactory, ProviderConfig, ProviderName } from "./providers.js";

export type Outcome = "ok" | "timeout" | "network" | "http" | "empty" | "not-json" | "oversize" | "invalid" | "semantic" | "no-time";

/** What happened with one (provider, model) pair. Only these facts are kept (req 2.8); model names are not secret. */
export interface Attempt {
  provider: ProviderName;
  model: string;
  outcome: Outcome;
  ms: number;
  status?: number;
}

export interface ChainDeps {
  config: ChainConfig;
  clientFactory?: ClientFactory;
  now?: () => number;
}

export type ChainResult<T> =
  | { ok: true; value: T; servedBy: ProviderName; model: string; attempts: Attempt[] }
  | { ok: false; attempts: Attempt[] };

/** If less time than this is left in the chain, the remaining providers are skipped (req 2.3). */
const MIN_BUDGET_MS = 500;

const encoder = new TextEncoder();

/** What one provider call produced, before it becomes an Attempt. */
type CallOutcome<T> = { outcome: "ok"; value: T } | { outcome: Exclude<Outcome, "ok">; status?: number };

/** Is the content bigger than the limit? Checks the string length first, because that is cheap. */
function isOversize(content: string): boolean {
  const max = AI_LIMITS.maxContentBytes;
  if (content.length > max) return true;
  // One UTF-16 unit is at most 3 bytes in UTF-8, so only longer strings can be over the limit.
  return content.length * 3 > max && encoder.encode(content).length > max;
}

/**
 * Calls the client and waits at most `budgetMs`. Two things stop a slow call: the AbortSignal (a client that
 * listens to it stops) and the race (a client that ignores it still loses at the same moment).
 */
async function callWithBudget(client: () => ChatClient, req: ChatRequest, budgetMs: number): Promise<string | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderCallError("timeout"));
    }, budgetMs);
  });
  try {
    return await Promise.race([client().complete(req, controller.signal), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** A timeout that is a positive, finite number, or the default. `readChainConfig` always gives one; a hand-made config might not. */
function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** The error a client threw, as an outcome. Only the kind and the HTTP status are used, never the message. */
function outcomeOfError(error: unknown): CallOutcome<never> {
  if (error instanceof ProviderCallError) {
    return error.kind === "http" && error.status !== undefined
      ? { outcome: "http", status: error.status }
      : { outcome: error.kind };
  }
  return { outcome: "network" };
}

/** Checks the content: not empty, not too big, valid JSON, then the caller's own check. */
function checkContent<T>(content: unknown, check: (json: unknown) => Checked<T>): CallOutcome<T> {
  if (typeof content !== "string" || content.trim() === "") return { outcome: "empty" };
  if (isOversize(content)) return { outcome: "oversize" }; // before JSON.parse and zod (req 2.5)
  const json = extractJson(content);
  if (!json.ok) return { outcome: json.reason };
  try {
    const checked = check(json.value);
    return checked.ok ? { outcome: "ok", value: checked.value } : { outcome: checked.reason };
  } catch {
    return { outcome: "invalid" }; // a check must not throw; if it does, the reply is unusable
  }
}

async function tryProvider<T>(
  provider: ProviderConfig,
  req: ChatRequest,
  check: (json: unknown) => Checked<T>,
  budgetMs: number,
  factory: ClientFactory,
): Promise<CallOutcome<T>> {
  try {
    const content = await callWithBudget(() => factory(provider, budgetMs), req, budgetMs);
    return checkContent(content, check);
  } catch (error) {
    return outcomeOfError(error);
  }
}

/**
 * Tries the configured (provider, model) pairs in order and returns the first reply that passes `check`.
 * Each pair is tried at most once; there are no retries (the next pair is the retry).
 */
export async function runChain<T>(
  req: ChatRequest,
  check: (json: unknown) => Checked<T>,
  deps: ChainDeps,
): Promise<ChainResult<T>> {
  const now = deps.now ?? Date.now;
  const factory = deps.clientFactory ?? createOpenAiClientFactory();
  const { providers } = deps.config;
  const providerTimeoutMs = positiveOr(deps.config.providerTimeoutMs, DEFAULT_PROVIDER_TIMEOUT_MS);
  const chainTimeoutMs = positiveOr(deps.config.chainTimeoutMs, DEFAULT_CHAIN_TIMEOUT_MS);
  const attempts: Attempt[] = [];
  const chainStart = now();

  // Chain loop: one pass over the (provider, model) pairs, in order, stopping at the first success.
  for (const [index, provider] of providers.entries()) {
    // Time maths: a pair gets its own limit, or what is left of the chain, whichever is smaller.
    // Example: chain 36 000 ms, limit 15 000 ms: the 1st gets 15 000, the 2nd 15 000, the 3rd min(15 000, 6 000) = 6 000.
    // With the defaults (30 000 / 15 000) two hanging targets use the whole chain and the 3rd gets no-time.
    // A 429 fails in a few ms, so the next model of the same provider still gets almost the whole budget.
    const remainingMs = chainTimeoutMs - (now() - chainStart);
    if (remainingMs < MIN_BUDGET_MS) {
      // Not enough time left for a useful call: mark this pair and all later ones, call none of them.
      for (const skipped of providers.slice(index)) {
        attempts.push({ provider: skipped.name, model: skipped.model, outcome: "no-time", ms: 0 });
      }
      break;
    }
    const budgetMs = Math.min(providerTimeoutMs, remainingMs);

    const started = now();
    const result = await tryProvider(provider, req, check, budgetMs, factory);
    const ms = Math.max(0, Math.round(now() - started));
    const attempt: Attempt = { provider: provider.name, model: provider.model, outcome: result.outcome, ms };
    if (result.outcome !== "ok" && result.status !== undefined) attempt.status = result.status;
    attempts.push(attempt);

    if (result.outcome === "ok") return { ok: true, value: result.value, servedBy: provider.name, model: provider.model, attempts };
  }
  return { ok: false, attempts };
}
