// Public entry point for @seance/core.
// Re-exports the review engine (sm2, gate, scoring) and the structure map with its question generator.
// Task 4 adds the AI schemas, prompt builders and response checks (no network here; that is @seance/ai).
// Task 7 adds the quiz and review modules (listed at the end of this file).
// Task 5 (`seance init`) adds markers, the manifest, write decisions, the checklist and project detection.

export { MAX_INTERVAL_DAYS, newCard, nextReview } from "./sm2.js";
export type { Card, Quality } from "./sm2.js";
export { DEFAULT_PASS_MARK, gateDecision } from "./gate.js";
export type { GateMode, GateReason, GateResult } from "./gate.js";
export { EXPLAIN_MISS_BELOW, scoreQuiz } from "./scoring.js";
export type { QuizAnswer, QuizQuestion, QuizResult, Rubric, SourceRef } from "./scoring.js";
export { buildStructureMap, MAP_LIMITS, normalisePath } from "./structure-map.js";
export type {
  ClassEntry,
  ExportEntry,
  FileEntry,
  FunctionEntry,
  ImportEntry,
  Language,
  MethodEntry,
  ParseIssue,
  SourceFile,
  StructureMap,
} from "./structure-map.js";
export { fnv1a32, generateStructuralQuestions } from "./structural-questions.js";
export type { StructuralConcept, StructuralQuestion, StructuralQuestionOptions } from "./structural-questions.js";
export {
  AI_LIMITS,
  AiEnvelopeSchema,
  AiGradeSchema,
  AiQuestionSchema,
  CODE_CONCEPTS,
  DECISION_CONCEPT,
  EXTRA_CONCEPTS,
  QUIZ_CONCEPTS,
  QuizItemSchema,
  STRUCTURAL_CONCEPTS,
} from "./ai-schemas.js";
export type { AiQuestion, QuizConcept, QuizItem } from "./ai-schemas.js";
export { BLANK_ANSWER_FEEDBACK, isBlankAnswer, checkAiQuiz, checkGrade, extractJson, fillQuiz, keyTerms, keywordGrade, mapNames } from "./ai-check.js";
export type { CheckFailure, Checked } from "./ai-check.js";
export { DECISION_PROMPT_RULES, buildGradeMessages, buildQuizMessages, selectExcerpts, summarizeMap } from "./ai-prompts.js";
export type { ChatMessage, Excerpt } from "./ai-prompts.js";
export {
  AUTO_END,
  AUTO_START,
  RULES_END,
  RULES_START,
  appendBlock,
  findBlock,
  hasAutoSection,
  mergeAutoSections,
  replaceBlockBody,
} from "./markers.js";
export type { AutoMerge, BlockState } from "./markers.js";
export { MAX_MANIFEST_RECORDS, ManifestSchema, SeanceConfigSchema, TEMPLATE_VERSION, firstIssuePath } from "./seance-config.js";
export type { InitSettings, Manifest, ManifestRecord, SeanceConfig, Target } from "./seance-config.js";
export { MANIFEST_PATH, contentHash, decideFileWrite, normaliseForHash, planInit } from "./write-plan.js";
export type { Existing, FileAction, InitPlan, PlanAction, PlannedWrite } from "./write-plan.js";
export { DEPENDENCY_GUARD_SCRIPT, classifyShellCommand, guardMessage } from "./dependency-guard.js";
export type { GuardVerdict } from "./dependency-guard.js";
export { DECISIONS_TEMPLATE, renderInitFiles } from "./init-templates.js";
export type { RenderedUnit } from "./init-templates.js";
export { CHECKLIST, CHECKLIST_IDS, InitAnswersSchema, cleanAnswerText, evaluateChecklist } from "./init-checklist.js";
export { detectProject } from "./init-detect.js";
export type { Detected, FolderSnapshot } from "./init-detect.js";
export type {
  Answer,
  AnswerSource,
  ChecklistId,
  ChecklistItem,
  ChecklistResult,
  InitAnswers,
  Suggestion,
} from "./init-checklist.js";
export { STATE_LIMITS, STATE_PATH, SeanceStateSchema, emptyState, serializeState } from "./seance-state.js";
export type { LastSync, PendingQuiz, SeanceState, SnapshotValue } from "./seance-state.js";
export { parseNulPaths, parseNumstatZ } from "./git-parse.js";
export type { NumstatEntry } from "./git-parse.js";
export {
  MAX_CHANGED_FILES,
  MAX_MAP_FILES,
  buildSnapshot,
  changeFingerprint,
  isExcludedPath,
  mergeChangeLists,
  pickMapFiles,
  selectNewChanges,
} from "./sync-changes.js";
export type { ChangeKind, ChangedFile, RawChange } from "./sync-changes.js";
export { ENTRY_PATTERN, MAX_CHANGELOG, MAX_ENTRY_CHARS, MAX_TABLE_ROWS, cleanInline, formatChangelogEntry, parseChangelog, renderAutoBody } from "./sync-render.js";
export type { SyncSummary } from "./sync-render.js";
// Task 7 (`seance quiz`, `seance review`): terminal-safe text, map summary, quiz session, review cards and state updates.
export { toPlainText } from "./terminal-text.js";
export type { PlainTextOptions } from "./terminal-text.js";
export { MAX_SUMMARY_FILES, formatMapSummary } from "./map-summary.js";
export {
  answerChoice,
  answerGraded,
  currentQuestion,
  finishSession,
  formatQuizResult,
  isComplete,
  pickQuizSource,
  qualityFor,
  reorderChoices,
  startSession,
} from "./quiz-session.js";
export type { AnswerOutcome, QuizSession, QuizSource, QuizSummary } from "./quiz-session.js";
export {
  MAX_QUIZ_FILES,
  MAX_REVIEW_PER_SESSION,
  QuizProgressSchema,
  ReviewCardSchema,
  applyQuizResult,
  applyReviewResult,
  cardKey,
  promptKey,
  dueCards,
  nextDueDate,
  pickQuizFiles,
  quizSeed,
  readProgress,
} from "./quiz-cards.js";
export type { DueCard, QuizApply, QuizProgress, QuizRecord, ReviewCard, ReviewOutcome } from "./quiz-cards.js";
// Task 8 (hosted API): capped map schema, API request/response schemas, errors, rate limiter and CLI client helpers.
export { MAP_SCHEMA_LIMITS, StructureMapSchema } from "./structure-map-schema.js";
export {
  API_LIMITS,
  GradeRequestSchema,
  GradeResponseSchema,
  QuizRequestSchema,
  QuizResponseSchema,
  SERVED_BY_GRADE,
  SERVED_BY_QUIZ,
  SourceFilesSchema,
  StructureRequestSchema,
  StructureResponseSchema,
} from "./api-schemas.js";
export type { GradeResponse, QuizResponse } from "./api-schemas.js";
export { API_ERROR_CODES, ApiErrorSchema, apiError } from "./api-errors.js";
export type { ApiErrorCode, ApiErrorResponse } from "./api-errors.js";
export { HOSTED_RATE_RULES, RATE_MAX_KEYS, createRateLimiter, rateKey } from "./rate-limit.js";
export type { RateDecision, RateLimiter, RateRule } from "./rate-limit.js";
export { fitQuizFiles, parseApiUrl, parseGradeResponse, parseQuizResponse } from "./api-client.js";
// Task 9 (web app): quiz assembly from an API reply or the map alone.
export { QUIZ_SIZE, assembleQuiz } from "./quiz-assembly.js";
export type { AssembledQuiz } from "./quiz-assembly.js";
// Task 9 review: strict schemas for the last result and the consent flag the web app stores.
export { ConsentSchema, LastResultSchema, STORED_LIMITS } from "./stored-schemas.js";
export type { LastResult } from "./stored-schemas.js";
// Task 13 (decision log): the DECISIONS.md format, parser, state compare and the sync check. The template is exported with the init templates above.
export {
  DECISIONS_PATH,
  DECISION_FIELDS,
  DECISION_LABELS,
  DECISION_LIMITS,
  DecisionLogStateSchema,
  compareDecisionLog,
  decisionCheck,
  decisionKey,
  decisionLogState,
  decisionPromptText,
  hasChoice,
  latestDecision,
  parseDecisionLog,
  renderDecisionEntry,
} from "./decision-log.js";
export type { DecisionCompare, DecisionEntry, DecisionField, DecisionLog, DecisionLogState, DecisionRead } from "./decision-log.js";
// Task 11 (MCP server): limits, tool names, input schemas, fixed errors, quiz sessions and the three read-only views.
export {
  EmptyInputSchema,
  GetDecisionsInputSchema,
  MCP_ERRORS,
  MCP_INPUT_SCHEMAS,
  MCP_LIMITS,
  MCP_TOOL_NAMES,
  QUIZ_ID_PATTERN,
  SubmitAnswerInputSchema,
  capJsonText,
  fitList,
  isSafeRelativePath,
  mcpError,
  replyFromJson,
  toolText,
} from "./mcp-tools.js";
export type { McpErrorCode, McpToolName, ToolReply } from "./mcp-tools.js";
export { emptyStore, findQuiz, openQuiz, pruneStore, publicQuestion, shownQuestionId, submitAnswer } from "./mcp-quiz.js";
export type { McpQuiz, McpQuizStore, PublicQuestion, Reveal, SubmitInput, SubmitResult } from "./mcp-quiz.js";
export { decisionsView, dueReviewsView, projectContextView } from "./mcp-views.js";
export { dropRepeatedSubjects, normalizeSubject, subjectKey, subjectOf } from "./quiz-subjects.js";
