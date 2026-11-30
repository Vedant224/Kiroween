// The real dependencies of the three handlers (Task 8): the process env (read at call time), console.log, the clock,
// and one in-memory rate limiter per endpoint that lives as long as the function instance. Only the entry files use this.
import { HOSTED_RATE_RULES, createRateLimiter } from "@seance/core";
import type { RateLimiter } from "@seance/core";
import type { HandlerDeps } from "./handlers.js";

// Module-level on purpose: the counts survive between requests that reach the same instance (a cold start resets them).
const limiters: Record<"structure" | "quiz" | "grade", RateLimiter> = {
  structure: createRateLimiter(HOSTED_RATE_RULES.structure),
  quiz: createRateLimiter(HOSTED_RATE_RULES.quiz),
  grade: createRateLimiter(HOSTED_RATE_RULES.grade),
};

export function realDeps(route: "structure" | "quiz" | "grade"): HandlerDeps {
  return {
    // A getter, so a changed Netlify env var is seen without a restart under `netlify dev`.
    get env() {
      return process.env;
    },
    now: Date.now,
    limiter: limiters[route],
    log: (line) => console.log(line),
  };
}
