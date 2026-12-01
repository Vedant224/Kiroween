# Design: hosted API on Netlify Functions (Task 8)

Core stays pure (no fetch, env, clock or Netlify types). Handlers in `apps/web/netlify/lib/` get every outside thing as a dep and are tested by calling them with a real `Request`. Defaults D1-D3 of `requirements.md` are written in; a changed decision touches only the places marked with its id. No new npm package. Reused as they are: `buildStructureMap`, `MAP_LIMITS`, `normalisePath` (`structure-map.ts`, `normalisePath` gets exported from `index.ts`), `generateStructuralQuestions`, `QuizItemSchema`, `QuizItem`, `AI_LIMITS` (`ai-schemas.ts`), `fillQuiz` (`ai-check.ts`), `firstIssuePath` (`seance-config.ts`), `toPlainText`, `pickQuizSource`, `QuizProgressSchema` (both extended, req 9.2, 9.9); `generateQuiz`, `gradeExplanation`, `readChainConfig`, `createOpenAiClientFactory`, `ChainConfig`, `ClientFactory`, `Env` (`@seance/ai`); `Prompter` (`prompter.ts`), `createBackend` (`quiz-backend.ts`, extended).

## Data flow
```mermaid
flowchart LR
  R[Request] --> M{POST?} -->|no| E405[405]
  M -->|yes| L{limiter check<br/>key from context.ip} -->|over| E429[429 + Retry-After]
  L --> C{application/json?} -->|no| E415[415]
  C --> B[readCappedBody 100 KB] -->|over| E413[413]
  B --> J[JSON.parse] -->|bad| E400a[400 invalid_json]
  J --> S[zod request schema] -->|bad| E400b[400 invalid_body + path]
  S --> H[buildStructureMap]
  H -->|structure| SM{StructureMapSchema} -->|ok| OK1[200 map]
  SM -->|bad| E422[422]
  H -->|quiz| Q[generateQuiz with hostedChainConfig] --> OK2[200 questions, servedBy]
  S -->|grade| G[gradeExplanation with hostedChainConfig] --> OK3[200 grade]
```
CLI: `pickQuizSource` -> `hosted` -> consent prompt (D1) -> `fitQuizFiles` -> `POST /api/quiz` -> `parseQuizResponse` -> `fillQuiz` top-up; any failure -> local structural questions.

## Types
```ts
// core/api-schemas.ts
export const API_LIMITS = {
  maxBodyBytes: 102_400, maxFiles: 50, maxPathChars: 300, maxContentChars: 102_400,
  maxSeed: 4_294_967_295, maxAttempt: 1_000, maxResponseBytes: 262_144, maxQuestions: 10,
} as const;
export const SourceFilesSchema;      // array 1..50 of strictObject { path, content }; see "Request schemas"
export const StructureRequestSchema; // strictObject { files }
export const QuizRequestSchema;      // strictObject { files, seed?: int 0..maxSeed, attempt?: int 0..maxAttempt }
export const GradeRequestSchema;     // strictObject { item: QuizItemSchema, answer: string max 2 000 }, item.kind must be "explain"
export const SERVED_BY_QUIZ = ["gemini", "nvidia", "openrouter", "structural"] as const;
export const SERVED_BY_GRADE = ["gemini", "nvidia", "openrouter", "keyword"] as const;
export const StructureResponseSchema;  // object { map: StructureMapSchema }
export const QuizResponseSchema;       // object { questions: unknown[] max 10, servedBy: enum SERVED_BY_QUIZ, model?: string 1..200 }
export const GradeResponseSchema;      // object { score: number 0..1, feedback: string max 500, rough: boolean, servedBy: enum SERVED_BY_GRADE, model?: string 1..200 }
export type QuizResponse = { questions: QuizItem[]; servedBy: (typeof SERVED_BY_QUIZ)[number]; model?: string };
export type GradeResponse = z.infer<typeof GradeResponseSchema>;

// core/structure-map-schema.ts
export const MAP_SCHEMA_LIMITS = { maxFiles: 50, maxListEntries: 2_000, maxNameChars: 500, maxMessageChars: 1_000, maxLine: 10_000_000 } as const;
export const StructureMapSchema;     // z.object for StructureMap with the caps above; see "Map schema"

// core/api-errors.ts
export const API_ERROR_CODES = ["method_not_allowed", "rate_limited", "unsupported_media_type", "payload_too_large",
  "invalid_json", "invalid_body", "map_too_large", "internal"] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
export const ApiErrorSchema;         // strictObject { error: strictObject { code: enum, message: string 1..200 } }
export interface ApiErrorResponse { status: number; headers: Record<string, string>; body: { error: { code: ApiErrorCode; message: string } } }
export function apiError(code: ApiErrorCode, detail?: { retryAfterSec?: number; path?: string }): ApiErrorResponse;
// RangeError: rate_limited without an integer retryAfterSec >= 1

// core/rate-limit.ts
export interface RateRule { limit: number; windowMs: number }       // limit int >= 1, windowMs int >= 1 000
export interface RateDecision { allowed: boolean; remaining: number; retryAfterSec: number }  // retryAfterSec 0 when allowed
export interface RateLimiter { check(key: string, nowMs: number): RateDecision; size(): number }
export const HOSTED_RATE_RULES: { structure: RateRule; quiz: RateRule; grade: RateRule };  // D2: 60/20/60 per 600 000 ms
export const RATE_MAX_KEYS = 5_000;
export function createRateLimiter(rule: RateRule, options?: { maxKeys?: number }): RateLimiter;  // RangeError for a bad rule
export function rateKey(ip: string | undefined): string;

// core/api-client.ts (used by the CLI now, by the web app in Task 9)
export function parseApiUrl(text: string | undefined): URL | undefined;
export function fitQuizFiles(files: readonly SourceFile[], extra: { seed: number; attempt: number }, maxBytes?: number):
  { files: SourceFile[]; dropped: number };                       // maxBytes default API_LIMITS.maxBodyBytes
export function parseQuizResponse(json: unknown, sentPaths: readonly string[]): QuizResponse | null;
export function parseGradeResponse(json: unknown): GradeResponse | null;

// core/quiz-session.ts (changed)
export type QuizSource = "offline" | "local-ai" | "hosted" | "structural";
export function pickQuizSource(input: { offline: boolean; providerCount: number; hostedUrl?: URL }): QuizSource;

// ai/hosted-config.ts
export const HOSTED_TIMEOUTS = { providerDefault: 10_000, providerMax: 15_000, chainDefault: 20_000, chainMax: 24_000 } as const;  // D3
export function hostedChainConfig(env: Env): ChainConfig;

// apps/web/netlify/lib/http.ts
export interface NetlifyContext { ip?: string; requestId?: string }
export interface FunctionConfig { path: string; rateLimit?: { windowLimit: number; windowSize: number; aggregateBy: ("ip" | "domain")[] } }
export type BodyRead = { ok: true; text: string } | { ok: false; code: "payload_too_large" | "invalid_json" };
export function readCappedBody(req: Request, maxBytes: number): Promise<BodyRead>;
export function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response;
export function errorResponse(error: ApiErrorResponse): Response;
export function isJsonContentType(header: string | null): boolean;

// apps/web/netlify/lib/handlers.ts
export interface HandlerDeps {
  env: Env;                         // process.env in production, a plain object in tests
  clientFactory?: ClientFactory;    // default createOpenAiClientFactory(); tests pass a fake
  now: () => number;                // ms, for the limiter and the log's `ms`
  limiter: RateLimiter;             // one per endpoint and instance
  log: (line: string) => void;      // console.log in production
}
export function handleStructure(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response>;
export function handleQuiz(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response>;
export function handleGrade(req: Request, context: NetlifyContext, deps: HandlerDeps): Promise<Response>;

// apps/web/netlify/lib/deps.ts: module-level limiters (one per instance), env read at call time
export function realDeps(route: "structure" | "quiz" | "grade"): HandlerDeps;

// apps/web/netlify/functions/quiz.ts (same shape for structure.ts and grade.ts)
//   default export: (req, context) => handleQuiz(req, context, realDeps("quiz"))
//   export const config = { path: "/api/quiz", rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] } } satisfies FunctionConfig;
//   The config must be a literal object: Netlify reads it statically at deploy (D2). grade: windowLimit 20; structure: no rateLimit.

// cli/hosted-api.ts
export const DEFAULT_API_URL: string | undefined = undefined;   // Task 10 sets the deployed URL
export const HOSTED_CLIENT_TIMEOUT_MS = 30_000;
export type HostedReply = { ok: true; json: unknown } | { ok: false; reason: "timeout" | "network" | "rate limited" | "invalid reply" | `HTTP ${number}` };
export interface HostedApi { host: string; post(path: "/api/quiz" | "/api/grade", body: unknown): Promise<HostedReply> }
export function createHostedApi(url: URL, deps?: { fetch?: typeof fetch; timeoutMs?: number }): HostedApi;

// cli/quiz-backend.ts (changed)
export interface QuizBackend { /* Task 7 fields */ destination: string }  // "your AI providers (gemini, nvidia)" | "the Seance API (host)"
export function createBackend(source: QuizSource, deps: { config: ChainConfig; clientFactory?: ClientFactory;
  hosted?: HostedApi; warn?: (line: string) => void }): QuizBackend;   // hosted requires deps.hosted
```

## Request schemas (req 2.7, 5.1, 6.1)
- `path`: string 1..300 chars with no char in `[\x00-\x1f\x7f-\x9f]`; `content`: string of at most 102 400 chars.
- `files`: 1..50 entries; `superRefine` adds an issue at `files.{i}.path` when `normalisePath(path)` is `""` or equals an earlier entry's normalised path. With the body cap (open question 11) a passing body never makes `buildStructureMap` throw.
- `seed` and `attempt` default to 0 in the handler, not in the schema.
- `GradeRequestSchema` refines `item.kind === "explain"` with the issue path `item.kind`.
- All request objects are `z.strictObject`. Response schemas are `z.object` (a newer API may add fields; the CLI ignores them).

## Map schema (req 4.2)
`z.object` mirroring `structure-map.ts`: `schemaVersion: z.literal(1)`, `files` 0..50. Every list (`imports`, `names`, `exports`, `functions`, `classes`, `methods`, `calls`, `calledNames`, `mentionedNames`, `accessors`, `commonjsExports`, `errors`) at most 2 000 entries; every name, path, `source`, `from`, `defaultName`, `namespace`, `superClass` 1..500 chars (`name` of `export *` is `"*"`); `message` at most 1 000 chars; `line`, `lines` ints 0..10 000 000; `params` int 0..10 000; `language` the `Language` enum; booleans as booleans. A type test checks `z.infer<typeof StructureMapSchema>` is assignable to `StructureMap`.

## Client key (req 3.3, 3.4)
`rateKey(ip)`: not a string, empty after trim, or longer than 100 chars -> `unknown`. Remove a `%zone` suffix and surrounding `[ ]`. Dotted IPv4 (4 decimal parts, each 0..255) -> the 4 numbers joined by `.` (`010` -> `10`). `::ffff:a.b.c.d` (any case) -> the IPv4 rule. IPv6 (hex groups of 1..4 digits, at most one `::`, exactly 8 groups after expanding `::`) -> first 4 groups lower-case without leading zeros, joined by `:`, plus `::/64`. Anything else -> `unknown`.

## Rate limiter (req 3.2)
A `Map<string, { start: number; count: number }>` kept in insertion order. `check(key, now)`:
1. Entry missing, `now >= start + windowMs` or `now < start` -> delete it and insert `{ start: now, count: 0 }` (at the end). Then, while `size > maxKeys`, delete the first entry.
2. `count < limit` -> `count += 1`, return `{ allowed: true, remaining: limit - count, retryAfterSec: 0 }`.
3. Else return `{ allowed: false, remaining: 0, retryAfterSec: max(1, ceil((start + windowMs - now) / 1000)) }` (a denied request is not counted).
`maxKeys` default `RATE_MAX_KEYS`; must be an int >= 1.

## Errors (req 2, 4.2, 8.1)
| code | status | message | extra header |
|---|---|---|---|
| `method_not_allowed` | 405 | `Use POST for this endpoint.` | `Allow: POST` |
| `rate_limited` | 429 | `Too many requests. Try again in {n} seconds.` (`1 second` when n = 1) | `Retry-After: {n}` |
| `unsupported_media_type` | 415 | `Send the body as JSON (Content-Type: application/json).` | |
| `payload_too_large` | 413 | `The request is larger than 100 KB. Send fewer or smaller files.` | |
| `invalid_json` | 400 | `The body is not valid JSON.` | |
| `invalid_body` | 400 | `The request body is not valid at {path}.` (`path` default `(root)`) | |
| `map_too_large` | 422 | `This code is too large or unusual to map. Try fewer or smaller files.` | |
| `internal` | 500 | `Something went wrong on our side. Try again later.` | |

`path` comes from `firstIssuePath` (keys and indexes of our schema; a request has no record keys, so no user text gets in) and is cut to 120 chars. `jsonResponse` adds `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

## Body reading (req 2.4-2.6)
`readCappedBody`: `Content-Length` matching `/^\d+$/` and above the cap -> `payload_too_large` without reading. `req.body === null` -> `{ ok: true, text: "" }`. Else read chunks with `getReader()`, add up `byteLength`; once the total passes the cap, `reader.cancel()` and return `payload_too_large`. Decode the joined bytes with `new TextDecoder("utf-8", { fatal: true })` (a BOM is dropped); a decode error -> `invalid_json`. `isJsonContentType`: the part before `;`, trimmed and lower-cased, equals `application/json`.

## Handler flow (req 2-8)
Each handler: `t0 = now()`; 405 check; `limiter.check(rateKey(context.ip), t0)`; content type; `readCappedBody`; `JSON.parse` in try/catch; schema `safeParse`; then the endpoint work in try/catch (500 on throw). Quiz: `generateQuiz({ map: buildStructureMap(files), files, seed, attempt }, { config: hostedChainConfig(env), clientFactory })`, answer `{ questions, servedBy, ...(model ? { model } : {}) }`. Grade: `gradeExplanation(item, answer, ...)`, answer `{ score, feedback, rough, servedBy, model? }`. Last: `log(JSON.stringify({ route, status, ms: now() - t0, servedBy?, error? }))`.

## Hosted config (req 7.2, D3)
`hostedChainConfig(env)` = `readChainConfig(env)` with the two timeouts replaced. For `AI_PROVIDER_TIMEOUT_MS` (and `AI_CHAIN_TIMEOUT_MS`): a trimmed value of digits only inside `readChainConfig`'s range (1 000..60 000, and 1 000..120 000) is used as `min(value, providerMax)` (and `chainMax`); anything else (missing, blank, not digits, out of range) gives the hosted default. `readChainConfig` cannot tell "unset" from "set to the CLI default", so `hosted-config.ts` repeats its digit and range test; E4 and P6 pin both to the same behaviour.

## CLI client (req 9)
- `parseApiUrl(text)`: blank -> `undefined`; `new URL` throws -> `undefined`; protocol `https:`, or `http:` with hostname `localhost`, `127.0.0.1` or `[::1]`; no username or password; pathname `/` (or empty), no search, no hash; returns `new URL(url.origin)`.
- `fitQuizFiles`: walks `files` in order and keeps the longest prefix whose `JSON.stringify({ files, seed, attempt })` is at most `maxBytes` UTF-8 bytes; `dropped = files.length - kept`.
- `parseQuizResponse(json, sentPaths)`: `QuizResponseSchema.safeParse` fails -> `null`; each question that passes `QuizItemSchema` and whose `source.path` is in `sentPaths.map(normalisePath)` is kept; 0 kept -> `null`. `parseGradeResponse`: schema or `null`.
- `createHostedApi(url).post(path, body)`: `fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(timeoutMs) })`; status 429 -> `rate limited`; other non-200 -> `HTTP {status}`; the body is read with a 262 144-byte cap and `JSON.parse`d (over the cap or bad JSON -> `invalid reply`); abort/timeout -> `timeout`; any other throw -> `network`. Never throws. `host` is `url.host`.
- Hosted backend: `makeQuiz` sends `fitQuizFiles(input.files, ...)`, then `parseQuizResponse`; `null` or a failed reply -> `warn("Seance API unavailable ({reason}); questions from the code structure")` and the structural backend's quiz; 1-4 questions -> `fillQuiz(questions, structural)`; more than 5 -> the first 5 (changed after review). `grade` posts `{ item, answer }` (answer cut to 2 000 chars), `parseGradeResponse`, else `warn("...; graded by keywords")` and keyword grading. `sendsCode: true`, `label: host`, `destination: "the Seance API ({host})"`.
- Consent (D1): `quiz.ts` asks the 9.3 `select` through the `Prompter` before the "sending code" line, only for `hosted`; "No" swaps the backend for `createBackend("structural", ...)`. `review.ts` asks once before the first hosted grade. (changed after review) `quiz.ts` computes `fitQuizFiles` before the question (it needs n and KB for the text) but keeps `files`, `map` and `bytes` as read; only after a Yes does it print the left-out line and switch to the narrowed files, map and KB. On "No", and when no file fits, the structural backend gets the full map and files.

## Correctness properties (fast-check, pure functions only)
| # | Function | Property |
|---|---|---|
| P1 | `StructureMapSchema` | For any 1-5 files (paths from `[a-z]{1,8}(/[a-z]{1,8}){0,2}\.(ts|js)`, unique, content from a JS-ish token alphabet up to 2 KB), `StructureMapSchema.safeParse(buildStructureMap(files)).success` is true. |
| P2 | `QuizRequestSchema` | For any JSON value (`fc.jsonValue()` and well-formed file arrays), if `safeParse` succeeds and `JSON.stringify(body)` is at most 102 400 bytes, `buildStructureMap(data.files)` does not throw. |
| P3 | `createRateLimiter` | For any rule (limit 1..10, window 1..120 s), any key list (1..5 keys) and non-decreasing times: per key, allowed checks inside one window are at most `limit`; a check is allowed whenever fewer than `limit` allowed checks of that key fall in its window (compared with a reference model that replays the same calls; changed after review, so a limiter that always denies fails); a denied check has `1 <= retryAfterSec <= ceil(windowMs / 1000)`; `size() <= maxKeys` (maxKeys 1..5) after every check. |
| P4 | `rateKey` | Never throws for any string or `undefined`; the result is `unknown`, a dotted IPv4 or ends with `::/64`; two IPv6 addresses with the same first 64 bits (generated as 8 groups) give the same key; an IPv4 `a.b.c.d` and `::ffff:a.b.c.d` give the same key. |
| P5 | `apiError` | For every code (and `retryAfterSec` 1..3 600, `path` any string): `status` is 400..599, `body` passes `ApiErrorSchema`, the message has no `{`; `rate_limited` has `Retry-After` equal to `String(retryAfterSec)`; `path` text longer than 120 chars is cut. |
| P6 | `hostedChainConfig` | For any strings (or `undefined`) as the two timeout vars plus a fixed provider env: `1 000 <= providerTimeoutMs <= 15 000`, `1 000 <= chainTimeoutMs <= 24 000`; `providers` and `unconfigured` deep-equal `readChainConfig(env)`'s; for any integer `v` in 1 000..60 000 written as digits, `providerTimeoutMs` is `min(v, 15 000)`, and for any other string it is 10 000 (same shape for the chain: 1 000..120 000, `min(v, 24 000)`, else 20 000). |
| P7 | `fitQuizFiles` | For any files (0..10, content up to 30 KB) and `maxBytes` 100..200 000: the result is a prefix of the input; its body is at most `maxBytes` bytes; if `dropped > 0`, adding the next file would pass `maxBytes`. |
| P8 | `parseQuizResponse` | Never throws for `fc.jsonValue()`; every returned question passes `QuizItemSchema` and has a `source.path` in the normalised sent paths; a result is never an empty list (empty -> `null`). |
| P9 | `parseApiUrl` | Never throws; a returned URL has protocol `https:` or a loopback `http:` host, empty username and password, pathname `/`. |

## Example tests (exact values)
- E1 `rateKey`: `"203.0.113.7"` -> `"203.0.113.7"`; `" 203.0.113.007 "` -> `"203.0.113.7"`; `"::FFFF:203.0.113.7"` -> `"203.0.113.7"`; `"2001:db8:1:2:3:4:5:6"` -> `"2001:db8:1:2::/64"`; `"2001:DB8::1"` -> `"2001:db8:0:0::/64"`; `"[fe80::1%eth0]"` -> `"fe80:0:0:0::/64"`; `"256.1.1.1"`, `"1::2::3"`, `""`, `undefined` -> `"unknown"`.
- E2 limiter `{ limit: 2, windowMs: 60_000 }`: `check("a", 0)` -> `{ allowed: true, remaining: 1, retryAfterSec: 0 }`; `check("a", 1_000)` -> `{ true, 0, 0 }`; `check("a", 2_000)` -> `{ allowed: false, remaining: 0, retryAfterSec: 58 }`; `check("b", 2_000)` -> allowed; `check("a", 59_999)` -> `retryAfterSec: 1`; `check("a", 60_000)` -> `{ true, 1, 0 }`. With `maxKeys: 2`: keys `a`, `b`, `c` at time 0 -> `size()` 2 and `a` is fresh again (`check("a", 1)` -> `remaining: 1`).
- E3 `apiError("rate_limited", { retryAfterSec: 58 })` -> `{ status: 429, headers: { "Retry-After": "58" }, body: { error: { code: "rate_limited", message: "Too many requests. Try again in 58 seconds." } } }`; `retryAfterSec: 1` -> `...in 1 second.`; `apiError("invalid_body", { path: "files.0.path" })` -> message `The request body is not valid at files.0.path.`; `apiError("rate_limited")` throws `RangeError`.
- E4 `hostedChainConfig`: `{}` -> 10 000 / 20 000; `AI_PROVIDER_TIMEOUT_MS: "5000"` -> 5 000; `"60000"` -> 15 000; `"60001"`, `"999"`, `"abc"`, `" "` -> 10 000; `AI_CHAIN_TIMEOUT_MS: "120000"` -> 24 000; `"18000"` -> 18 000.
- E5 `fitQuizFiles` of 3 files `{ path: "a{i}.ts", content: "a".repeat(40_000) }`, seed 0, attempt 0 -> 2 files kept, `dropped: 1`; 0 files -> `{ files: [], dropped: 0 }`.
- E6 `parseApiUrl`: `"https://seance.netlify.app"` and `"https://seance.netlify.app/"` -> origin `https://seance.netlify.app`; `"http://localhost:8888"` -> `http://localhost:8888`; `"http://example.com"`, `"https://u:p@x.app"`, `"https://x.app/api"`, `"https://x.app/?a=1"`, `"ftp://x"`, `""` -> `undefined`.
- E7 `parseQuizResponse({ questions: [q("src/a.ts"), q("src/b.ts")], servedBy: "gemini", model: "m" }, ["./src/a.ts"])` -> 1 question (`src/a.ts`); `servedBy: "evil"` -> `null`; all questions dropped -> `null`.
- Handler tests (`apps/web/netlify/lib/handlers.test.ts`, real `Request`, fixture `FILES = [{ path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }\nexport async function load() { return add(1, 2); }\n" }]`, `env = {}` unless stated, `now` fixed at 0):
  - H1 `GET /api/quiz` -> 405, header `Allow: POST`, body `ApiErrorSchema`, the limiter is not called.
  - H2 POST `text/plain` -> 415; `application/json; charset=UTF-8` is accepted.
  - H3 a 102 401-byte body streamed without `Content-Length` -> 413; `Content-Length: 200000` with a 10-byte body -> 413 without reading; exactly 102 400 bytes of valid JSON whitespace-padded -> not 413.
  - H4 body `{` -> 400 `invalid_json`; bytes `0xff 0xfe` -> 400 `invalid_json`; empty body -> 400 `invalid_json`.
  - H5 `{ "files": [] }` -> 400 message `The request body is not valid at files.`; `{ "files": FILES, "extra": 1 }` -> `... at (root).`; two files `a.ts` and `./a.ts` -> `... at files.1.path.`; the response text contains neither `"expected"` nor the file content.
  - H6 limiter `{ limit: 2 }`: third POST from `context.ip = "203.0.113.7"` -> 429, `Retry-After: 600`; a POST from `"198.51.100.1"` -> not 429; `x-forwarded-for: 198.51.100.1` with `context.ip = "203.0.113.7"` -> still 429.
  - H7 quiz, `env = {}` -> 200, `servedBy: "structural"`, `questions` deep-equal the `QuizItemSchema`-valid `{ ...q, origin: "structural" }` of `generateStructuralQuestions(buildStructureMap(FILES), { count: 5, seed: 0, attempt: 0 })`, no `model`; the fake factory is never called.
  - H8 quiz, Gemini configured, fake client throws `ProviderCallError("timeout")` -> 200, same questions as H7, `servedBy: "structural"`; with the Task 4 valid fake reply -> 200, `servedBy: "gemini"`, `model` set.
  - H9 grade with an `mcq` item -> 400 `... at item.kind.`; a 2 001-char answer -> `... at answer.`; a failing provider -> 200 `servedBy: "keyword"`, `rough: true`.
  - H10 structure -> 200 `{ map }` passing `StructureMapSchema`; a file with 2 001 top-level functions `function f{i}(){}` joined by `\n` (about 40 KB) -> 422 `map_too_large`.
  - H11 every response has the 3 headers of 8.1 and no `Access-Control-*` header; the `log` spy got exactly one line per request, and no line contains the file content, the answer text, the fake API key, `203.0.113.7` or a base URL.
  - H12 the entry files' `config`: quiz `{ path: "/api/quiz", rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] } }`, grade `windowLimit: 20`, structure `{ path: "/api/structure" }`.
  - H13 (changed after review) the fake client records the time limit it was made with; for quiz and grade, with `AI_PROVIDER_TIMEOUT_MS: "60000"` and `AI_CHAIN_TIMEOUT_MS: "120000"` (two models, all calls timing out) every call gets at most 15 000 (exactly 15 000 twice); with no timeout env a call gets 10 000; `AI_CHAIN_TIMEOUT_MS: "5000"` gives 5 000.
- CLI tests (`packages/cli/src/hosted-api.test.ts`, `quiz-backend.test.ts`, `commands/quiz.test.ts`; fake `fetch`):
  - C1 `pickQuizSource({ offline: false, providerCount: 0, hostedUrl })` -> `hosted`; with `providerCount: 1` -> `local-ai`; `offline: true` -> `offline`; no `hostedUrl` -> `structural`.
  - C2 fake fetch 200 with a valid reply -> questions from the reply; 429 with an HTML body -> line `Seance API unavailable (rate limited); questions from the code structure` and structural questions; a redirect (`fetch` throws `TypeError`) -> `(network)`; a reply over 262 144 bytes -> `(invalid reply)`; abort -> `(timeout)`.
  - C3 `seance quiz` with `SEANCE_API_URL=https://api.test` and no keys: the prompter gets the 9.3 question; answer No -> fetch is never called; answer Yes -> the line `seance quiz: sending code from {n} {file|files} ({kb} KB) to the Seance API (api.test); use --offline to keep it local` (n and kb as the Task 7 fixture gives them) and exactly one POST to `https://api.test/api/quiz`.
  - C4 the local-ai notice line of Task 7 is byte-identical after the `destination` change (existing quiz tests still pass).
  - C5 (changed after review) a hosted reply with 8 valid questions gives 5 questions, the first 5 of the reply.
  - C6 (changed after review) with 4 fitting files and 1 dropped file: on Yes the line `1 file left out (the API takes 100 KB)` is printed after the consent question and before the notice, and the POST holds only the fitted files; on No the line is not printed, nothing is posted, and the structural quiz is made from the full map (questions can point at the dropped file).
  - C7 (changed after review) when no file fits: the line `no file fits the API's 100 KB limit; questions from the code structure` is printed, no consent question is asked and `fetch` is never called.

## Decision field (added Dec 1: decision log; req 5.5, 9.10)

`QuizRequestSchema` = `z.strictObject({ files, seed?, attempt?, decision: z.string().min(1).max(DECISION_LIMITS.maxPromptChars).optional() })`. `handleQuiz`: after the schema check, `const entry = body.decision === undefined ? undefined : latestDecision(parseDecisionLog(body.decision))`; `generateQuiz({ map, files, seed, attempt, decision: entry && hasChoice(entry) ? entry : undefined }, ...)`. `fitQuizFiles(files, { seed, attempt, decision? })` counts the JSON of `decision` in the body size before it drops files. CLI `hostedBackend.makeQuiz`: when `input.decision` is set, body gets `decision: decisionPromptText(input.decision)` and `parseQuizResponse(json, [...sentPaths, DECISIONS_PATH])`.
Tests: H13 a body with a valid `decision` makes the fake client's user message contain `## Latest decision (DECISIONS.md)`; H14 `decision` of 4 097 characters -> 400 `invalid_body` at `decision`; H15 `decision: "no entry here"` -> 200 and a user message without the decision part; H16 the log line of H13 has no decision text; CLI: `fitQuizFiles` with a 4 KB decision keeps fewer files than without; a hosted reply with a `DECISIONS.md` question is kept only when a decision was sent; web: the request built by `apps/web/src/lib/api.ts` has no `decision` key.
