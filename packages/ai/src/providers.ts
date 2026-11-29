// Provider config and the OpenAI-compatible chat client. Gemini, NVIDIA and OpenRouter are all called
// through the `openai` SDK with their own base URL. Env is passed in; this file never reads process.env.
import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from "openai";
import type { ChatMessage } from "@seance/core";

export type ProviderName = "gemini" | "nvidia" | "openrouter";

/** The chain order: Gemini first, then NVIDIA, then OpenRouter (changed Nov 29 after live test). */
export const PROVIDER_NAMES: readonly ProviderName[] = ["gemini", "nvidia", "openrouter"];

/** One (provider, model) pair. A provider with 3 models is 3 entries that share the key and base URL. */
export interface ProviderConfig {
  name: ProviderName;
  baseURL: string;
  apiKey: string;
  model: string;
}

export interface ChainConfig {
  providers: ProviderConfig[]; // one entry per (provider, model) pair, in chain order: all models of Gemini, then NVIDIA, then OpenRouter
  unconfigured: ProviderName[];
  providerTimeoutMs: number;
  chainTimeoutMs: number;
}

export type Env = Readonly<Record<string, string | undefined>>;

// Same defaults as .env.example.
const DEFAULT_BASE_URLS: Record<ProviderName, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
  nvidia: "https://integrate.api.nvidia.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

// Raised from 8 s / 20 s after the first live test (a real quiz prompt took more than 8 s on Gemini and 11-15 s on a
// reasoning model). The hosted API (Task 8) sets its own lower limits to fit the Netlify function time limit; the CLI uses these.
export const DEFAULT_PROVIDER_TIMEOUT_MS = 15_000;
export const DEFAULT_CHAIN_TIMEOUT_MS = 30_000;

function nonBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** An https URL without a username or password (those would end up in logs and error texts). */
function isHttpsUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/** A whole number written in digits inside min..max, else the default (req 1.4, so a typo never breaks a quiz). */
function readTimeout(value: string | undefined, fallback: number, min: number, max: number): number {
  const text = nonBlank(value);
  if (text === undefined || !/^\d+$/.test(text)) return fallback;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

/** At most this many models are used per provider (added Nov 29: multiple models). */
export const MAX_MODELS_PER_PROVIDER = 5;

/** A model name is 1-200 printable ASCII characters with no whitespace (0x21-0x7e). */
const MODEL_NAME = /^[\x21-\x7e]{1,200}$/;

/**
 * Reads a comma-separated model list, e.g. "gemini-a, gemini-b". Each entry is trimmed; empty, invalid and
 * duplicate entries are dropped; the order is kept; at most 5 are returned (added Nov 29: multiple models).
 */
export function parseModelList(text: string | undefined): string[] {
  const models: string[] = [];
  for (const entry of (text ?? "").split(",")) {
    const model = entry.trim();
    if (!MODEL_NAME.test(model) || models.includes(model)) continue;
    models.push(model);
    if (models.length === MAX_MODELS_PER_PROVIDER) break;
  }
  return models;
}

/** One entry per model of one provider; an empty list when the key or all models are missing or the base URL is not a plain https URL. */
function readProvider(name: ProviderName, env: Env): ProviderConfig[] {
  const prefix = name.toUpperCase();
  const apiKey = nonBlank(env[`${prefix}_API_KEY`]);
  const models = parseModelList(env[`${prefix}_MODEL`]);
  const baseURL = nonBlank(env[`${prefix}_BASE_URL`]) ?? DEFAULT_BASE_URLS[name];
  if (apiKey === undefined || models.length === 0 || !isHttpsUrl(baseURL)) return [];
  return models.map((model) => ({ name, baseURL, apiKey, model }));
}

/** Reads the chain config from the env object that is passed in. Never throws. */
export function readChainConfig(env: Env): ChainConfig {
  const providers: ProviderConfig[] = [];
  const unconfigured: ProviderName[] = [];
  for (const name of PROVIDER_NAMES) {
    const entries = readProvider(name, env);
    if (entries.length > 0) providers.push(...entries);
    else unconfigured.push(name);
  }
  return {
    providers,
    unconfigured,
    providerTimeoutMs: readTimeout(env.AI_PROVIDER_TIMEOUT_MS, DEFAULT_PROVIDER_TIMEOUT_MS, 1_000, 60_000),
    chainTimeoutMs: readTimeout(env.AI_CHAIN_TIMEOUT_MS, DEFAULT_CHAIN_TIMEOUT_MS, 1_000, 120_000),
  };
}

// ---------------------------------------------------------------------------
// Chat client
// ---------------------------------------------------------------------------

export interface ChatRequest {
  messages: ChatMessage[];
  maxTokens: number;
}

/** What the chain needs from a provider: send messages, get the reply text (or null). */
export interface ChatClient {
  complete(req: ChatRequest, signal: AbortSignal): Promise<string | null>;
}

export type ClientFactory = (cfg: ProviderConfig, timeoutMs: number) => ChatClient;

/**
 * The only error a client may throw. Its message is fixed text: SDK messages can contain
 * response bodies or request details, so they are dropped (req 2.8).
 */
export class ProviderCallError extends Error {
  readonly kind: "timeout" | "network" | "http";
  readonly status?: number;

  constructor(kind: "timeout" | "network" | "http", status?: number) {
    super(status === undefined ? `provider call failed: ${kind}` : `provider call failed: ${kind} ${status}`);
    this.name = "ProviderCallError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

/** Sorts an SDK error into timeout, http (with status) or network. Everything else is `network`. */
function toProviderError(error: unknown): ProviderCallError {
  if (error instanceof APIUserAbortError || error instanceof APIConnectionTimeoutError) return new ProviderCallError("timeout");
  if (error instanceof APIConnectionError) return new ProviderCallError("network");
  if (error instanceof APIError && typeof error.status === "number") return new ProviderCallError("http", error.status);
  return new ProviderCallError("network");
}

/**
 * Makes clients that use the `openai` SDK. `fetch` is only for tests. The SDK never retries (the next
 * provider is the retry), never logs, and never falls back to OPENAI_* env vars because key and URL are always passed.
 */
export function createOpenAiClientFactory(opts: { fetch?: typeof fetch } = {}): ClientFactory {
  return (cfg, timeoutMs) => {
    const client = new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.baseURL,
      timeout: timeoutMs,
      maxRetries: 0,
      logLevel: "off",
      organization: null, // null stops the SDK from reading OPENAI_ORG_ID, OPENAI_PROJECT_ID,
      project: null, // OPENAI_WEBHOOK_SECRET and OPENAI_ADMIN_KEY from the environment
      webhookSecret: null,
      adminAPIKey: null,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
    return {
      async complete(req, signal) {
        try {
          const completion = await client.chat.completions.create(
            {
              model: cfg.model,
              messages: req.messages,
              response_format: { type: "json_object" },
              temperature: 0.2,
              max_tokens: req.maxTokens,
            },
            { signal },
          );
          const content = completion?.choices?.[0]?.message?.content;
          return typeof content === "string" ? content : null;
        } catch (error) {
          throw toProviderError(error);
        }
      },
    };
  };
}
