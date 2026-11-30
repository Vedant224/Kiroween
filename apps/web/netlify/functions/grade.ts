// Netlify function for POST /api/grade. Only wiring: the real work is in ../lib/handlers.ts.
import { handleGrade } from "../lib/handlers.js";
import { realDeps } from "../lib/deps.js";
import type { FunctionConfig, NetlifyContext } from "../lib/http.js";

const deps = realDeps("grade");

export default (req: Request, context: NetlifyContext): Promise<Response> => handleGrade(req, context, deps);

// A literal object: Netlify reads it statically at deploy.
export const config = { path: "/api/grade", rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] } } satisfies FunctionConfig;
