// The three API handlers (Task 8): structure, quiz and grade. Each one takes a web `Request` and gets everything from outside
// (env, AI client, clock, rate limiter, log) as deps, so tests call it directly. Order of checks: method, rate limit, content type, body size, JSON, schema, work.
import { createOpenAiClientFactory, generateQuiz, gradeExplanation, hostedChainConfig } from "@seance/ai";
import type { ClientFactory, Env } from "@seance/ai";
import {
  API_LIMITS,
  GradeRequestSchema,
  QuizRequestSchema,
  StructureMapSchema,
  StructureRequestSchema,
  apiError,
  buildStructureMap,
  firstIssuePath,
  hasChoice,
  latestDecision,
  parseDecisionLog,
  rateKey,
} from "@seance/core";
import type { ApiErrorCode, RateLimiter } from "@seance/core";
import { errorResponse, isJsonContentType, jsonResponse, readCappedBody } from "./http.js";
import type { NetlifyContext } from "./http.js";

export interface HandlerDeps {
  env: Env; // process.env in production, a plain object in tests
  clientFactory?: ClientFactory; // default createOpenAiClientFactory(); tests pass a fake
  now: () => number; // ms, for the limiter and the log's `ms`
  limiter: RateLimiter; // one per endpoint and instance
  log: (line: string) => void; // console.log in production
}

type Route = "structure" | "quiz" | "grade";

/** What the work of an endpoint gives back: the JSON body and, for the log, who served it. */
interface Done {
  body: unknown;
  servedBy?: string;
}

/** Thrown by `work` for an expected error such as `map_too_large`. */
class ApiFailure extends Error {
  constructor(readonly code: ApiErrorCode) {
    super(code);
    this.name = "ApiFailure";
  }
}

/** What a zod schema offers that we use (so this app needs no direct zod import). */
interface Checkable<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: Parameters<typeof firstIssuePath>[0] };
}

/** The same steps for every endpoint; only the schema and `work` differ. */
async function handle<T>(
  route: Route,
  schema: Checkable<T>,
  work: (data: T, deps: HandlerDeps) => Promise<Done>,
  req: Request,
  context: NetlifyContext,
  deps: HandlerDeps,
): Promise<Response> {
  const started = deps.now();
  let servedBy: string | undefined;
  let errorName: string | undefined;
  const finish = (response: Response): Response => {
    // One log line per request. It never holds a body, code, answer, IP, key, URL or error message (requirements 8.3).
    const line: Record<string, unknown> = { route, status: response.status, ms: deps.now() - started };
    if (servedBy !== undefined) line.servedBy = servedBy;
    if (errorName !== undefined) line.error = errorName;
    deps.log(JSON.stringify(line));
    return response;
  };
  try {
    if (req.method !== "POST") return finish(errorResponse(apiError("method_not_allowed")));
    const decision = deps.limiter.check(rateKey(context.ip), started);
    if (!decision.allowed) return finish(errorResponse(apiError("rate_limited", { retryAfterSec: decision.retryAfterSec })));
    if (!isJsonContentType(req.headers.get("content-type"))) return finish(errorResponse(apiError("unsupported_media_type")));
    const read = await readCappedBody(req, API_LIMITS.maxBodyBytes);
    if (!read.ok) return finish(errorResponse(apiError(read.code)));
    let json: unknown;
    try {
      json = JSON.parse(read.text);
    } catch {
      return finish(errorResponse(apiError("invalid_json")));
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) return finish(errorResponse(apiError("invalid_body", { path: firstIssuePath(parsed.error) })));
    const done = await work(parsed.data, deps);
    servedBy = done.servedBy;
    return finish(jsonResponse(200, done.body));
  } catch (error) {
    if (error instanceof ApiFailure) return finish(errorResponse(apiError(error.code)));
    errorName = error instanceof Error ? error.name : "NonError";
    return finish(errorResponse(apiError("internal")));
  }
}

/** The chain deps of a call: hosted time limits and, in tests, a fake client. */
function chainOf(deps: HandlerDeps): { config: ReturnType<typeof hostedChainConfig>; clientFactory: ClientFactory } {
  return { config: hostedChainConfig(deps.env), clientFactory: deps.clientFactory ?? createOpenAiClientFactory() };
}

export function handleStructure(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response> {
  return handle(
    "structure",
    StructureRequestSchema,
    async (data) => {
      const map = buildStructureMap(data.files);
      if (!StructureMapSchema.safeParse(map).success) throw new ApiFailure("map_too_large");
      return { body: { map } };
    },
    req,
    context,
    deps,
  );
}

export function handleQuiz(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response> {
  return handle(
    "quiz",
    QuizRequestSchema,
    async (data) => {
      const { files, seed = 0, attempt = 0 } = data;
      // The decision text is parsed again here, never trusted as an entry; without Chose and Why it is ignored (requirements 5.5).
      const entry = data.decision === undefined ? undefined : latestDecision(parseDecisionLog(data.decision));
      const decision = entry !== undefined && hasChoice(entry) ? entry : undefined;
      const quiz = await generateQuiz({ map: buildStructureMap(files), files, seed, attempt, ...(decision === undefined ? {} : { decision }) }, chainOf(deps));
      // No `attempts` and no `unconfigured`: the client does not need to know which providers exist (requirements 5.2).
      return { body: { questions: quiz.questions, servedBy: quiz.servedBy, ...(quiz.model === undefined ? {} : { model: quiz.model }) }, servedBy: quiz.servedBy };
    },
    req,
    context,
    deps,
  );
}

export function handleGrade(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response> {
  return handle(
    "grade",
    GradeRequestSchema,
    async (data) => {
      const grade = await gradeExplanation(data.item, data.answer, chainOf(deps));
      const body = { score: grade.score, feedback: grade.feedback, rough: grade.rough, servedBy: grade.servedBy, ...(grade.model === undefined ? {} : { model: grade.model }) };
      return { body, servedBy: grade.servedBy };
    },
    req,
    context,
    deps,
  );
}
