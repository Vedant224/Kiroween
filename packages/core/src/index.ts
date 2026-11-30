// Public entry point for @seance/core.
// Re-exports the review engine (sm2, gate, scoring) and the structure map with its question generator.
// Task 4 adds the AI schemas, prompt builders and response checks (no network here; that is @seance/ai).
// Task 5 (`seance init`) adds markers, the manifest, write decisions, the checklist and project detection.

export { MAX_INTERVAL_DAYS, newCard, nextReview } from "./sm2.js";
export type { Card, Quality } from "./sm2.js";
export { DEFAULT_PASS_MARK, gateDecision } from "./gate.js";
export type { GateMode, GateReason, GateResult } from "./gate.js";
export { EXPLAIN_MISS_BELOW, scoreQuiz } from "./scoring.js";
export type { QuizAnswer, QuizQuestion, QuizResult, Rubric, SourceRef } from "./scoring.js";
export { buildStructureMap, MAP_LIMITS } from "./structure-map.js";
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
export { generateStructuralQuestions } from "./structural-questions.js";
export type { StructuralConcept, StructuralQuestion, StructuralQuestionOptions } from "./structural-questions.js";
export {
  AI_LIMITS,
  AiEnvelopeSchema,
  AiGradeSchema,
  AiQuestionSchema,
  EXTRA_CONCEPTS,
  QUIZ_CONCEPTS,
  QuizItemSchema,
  STRUCTURAL_CONCEPTS,
} from "./ai-schemas.js";
export type { AiQuestion, QuizConcept, QuizItem } from "./ai-schemas.js";
export { checkAiQuiz, checkGrade, extractJson, fillQuiz, keyTerms, keywordGrade, mapNames } from "./ai-check.js";
export type { CheckFailure, Checked } from "./ai-check.js";
export { buildGradeMessages, buildQuizMessages, selectExcerpts, summarizeMap } from "./ai-prompts.js";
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
export { renderInitFiles } from "./init-templates.js";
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
