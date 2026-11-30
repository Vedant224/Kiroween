// Netlify function for POST /api/structure. Only wiring: the real work is in ../lib/handlers.ts.
import { handleStructure } from "../lib/handlers.js";
import { realDeps } from "../lib/deps.js";
import type { FunctionConfig, NetlifyContext } from "../lib/http.js";

const deps = realDeps("structure");

export default (req: Request, context: NetlifyContext): Promise<Response> => handleStructure(req, context, deps);

// A literal object: Netlify reads it statically at deploy.
export const config = { path: "/api/structure" } satisfies FunctionConfig;
