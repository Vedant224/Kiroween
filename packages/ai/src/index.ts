// Public entry point for @seance/ai: the AI provider chain, generateQuiz and gradeExplanation.
// Network I/O lives here; the schemas, prompts and checks it uses live in @seance/core.
export { runChain } from "./chain.js";
export type { Attempt, ChainDeps, ChainResult, Outcome } from "./chain.js";
export {
  createOpenAiClientFactory,
  MAX_MODELS_PER_PROVIDER,
  parseModelList,
  PROVIDER_NAMES,
  ProviderCallError,
  readChainConfig,
} from "./providers.js";
export type {
  ChainConfig,
  ChatClient,
  ChatRequest,
  ClientFactory,
  Env,
  ProviderConfig,
  ProviderName,
} from "./providers.js";
export { generateQuiz } from "./quiz.js";
export type { Quiz, QuizInput } from "./quiz.js";
export { gradeExplanation } from "./grade.js";
export type { Grade } from "./grade.js";
// Task 8: the chain config of the hosted API (shorter time limits).
export { HOSTED_TIMEOUTS, hostedChainConfig } from "./hosted-config.js";
