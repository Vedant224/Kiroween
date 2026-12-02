// Test helper (not part of the build): a tiny fake AI client for the handler tests, the fixture files, and request builders.
// Same idea as packages/ai/src/test-support/fake-client.ts (copied, not imported across packages). Nothing here touches the network.
import { ProviderCallError } from "@seance/ai";
import type { ChatRequest, ClientFactory, ProviderConfig } from "@seance/ai";
import { createRateLimiter } from "@seance/core";
import type { HandlerDeps } from "../handlers.js";

export const FILES = [
  {
    path: "src/math.ts",
    content: "export function add(a: number, b: number) { return a + b; }\nexport async function load() { return add(1, 2); }\n",
  },
];

/** What a fake provider does: answer with this text, or time out. */
export type FakeBehavior = { kind: "reply"; content: string } | { kind: "timeout" };

export function fakeFactory(behavior: FakeBehavior, calls: ProviderConfig[] = [], timeouts: number[] = [], requests: ChatRequest[] = []): ClientFactory {
  return (cfg, timeoutMs) => {
    timeouts.push(timeoutMs); // the time limit the chain gave this call (the budget): tests check it never passes the hosted maximum
    return {
      async complete(request) {
        calls.push(cfg);
        requests.push(request); // what the model was sent, so tests can check the messages
        if (behavior.kind === "timeout") throw new ProviderCallError("timeout");
        return behavior.content;
      },
    };
  };
}

/** An env with Gemini configured. The key and base URL are strings that must never show up in a response or a log line. */
export const SECRET_KEY = "gem-secret-key-12345";
export const SECRET_BASE_URL = "https://secret-gateway.example.test/v1";
export const GEMINI_ENV = { GEMINI_API_KEY: SECRET_KEY, GEMINI_MODEL: "gemini-test", GEMINI_BASE_URL: SECRET_BASE_URL };

/** Three questions about FILES that pass the grounding checks, so the chain accepts the reply. */
export function validQuizReply(): string {
  const source = { path: "src/math.ts", line: 1 };
  return JSON.stringify({
    questions: [
      // Choices of a name question must be names of the map (changed Dec 2 after manual test), so this one offers `add` and `load`.
      { kind: "mcq", concept: "call-graph", prompt: "Which function does `load` call?", choices: ["add", "load"], answer: "add", refs: ["load"], source },
      { kind: "mcq", concept: "async-functions", prompt: "Is `load` an async function?", choices: ["Yes", "No"], answer: "Yes", refs: ["load"], source },
      { kind: "mcq", concept: "parameters", prompt: "How many parameters does `add` take?", choices: ["1", "2", "3"], answer: "2", refs: ["add"], source },
    ],
  });
}

export interface TestDeps {
  deps: HandlerDeps;
  logs: string[];
  calls: ProviderConfig[];
  timeouts: number[]; // one per client made, in order
  requests: ChatRequest[]; // every request a client received, in order
}

/** Handler deps with a fixed clock (0), a real limiter and a log spy. */
export function makeDeps(options: { env?: Record<string, string>; behavior?: FakeBehavior; limit?: number; limiter?: HandlerDeps["limiter"] } = {}): TestDeps {
  const logs: string[] = [];
  const calls: ProviderConfig[] = [];
  const timeouts: number[] = [];
  const requests: ChatRequest[] = [];
  const deps: HandlerDeps = {
    env: options.env ?? {},
    clientFactory: fakeFactory(options.behavior ?? { kind: "timeout" }, calls, timeouts, requests),
    now: () => 0,
    limiter: options.limiter ?? createRateLimiter({ limit: options.limit ?? 1_000, windowMs: 600_000 }),
    log: (line) => logs.push(line),
  };
  return { deps, logs, calls, timeouts, requests };
}

/** A POST request with a JSON body (or any body) to the API. */
export function post(path: string, body: unknown, headers: Record<string, string> = { "content-type": "application/json" }): Request {
  const payload = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
  return new Request(`https://seance.test${path}`, { method: "POST", headers, body: payload });
}
