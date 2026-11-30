// Netlify function for POST /api/quiz. Only wiring: the real work is in ../lib/handlers.ts.
import { handleQuiz } from "../lib/handlers.js";
import { realDeps } from "../lib/deps.js";
import type { FunctionConfig, NetlifyContext } from "../lib/http.js";

const deps = realDeps("quiz");

export default (req: Request, context: NetlifyContext): Promise<Response> => handleQuiz(req, context, deps);

// A literal object: Netlify reads it statically at deploy.
export const config = { path: "/api/quiz", rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] } } satisfies FunctionConfig;
