// Request and response schemas of the hosted API (Task 8) with their size caps. Used by the Netlify functions
// (to check what clients send) and by the CLI and web app (to check what the API sends back). Pure: no I/O.
import { z } from "zod";
import { QuizItemSchema, AI_LIMITS, type QuizItem } from "./ai-schemas.js";
import { DECISION_LIMITS } from "./decision-log.js";
import { normalisePath } from "./map-basics.js";
import { StructureMapSchema } from "./structure-map-schema.js";

/** Every size limit of the API in one place. */
export const API_LIMITS = {
  maxBodyBytes: 102_400, // raw request body
  maxFiles: 50,
  maxPathChars: 300,
  maxContentChars: 102_400,
  maxSeed: 4_294_967_295,
  maxAttempt: 1_000,
  maxResponseBytes: 262_144, // largest reply the CLI reads
  maxQuestions: 10,
} as const;

// A path has no control characters (C0, DEL and C1).
const PATH_TEXT = /^[^\x00-\x1f\x7f-\x9f]+$/;

const sourceFileSchema = z.strictObject({
  path: z.string().min(1).max(API_LIMITS.maxPathChars).regex(PATH_TEXT),
  content: z.string().max(API_LIMITS.maxContentChars),
});

/** 1..50 files; no path may be empty after `normalisePath`, and no two may be the same after it. */
export const SourceFilesSchema = z
  .array(sourceFileSchema)
  .min(1)
  .max(API_LIMITS.maxFiles)
  .superRefine((files, ctx) => {
    const seen = new Set<string>();
    files.forEach((file, index) => {
      const path = normalisePath(file.path);
      if (path === "" || seen.has(path)) ctx.addIssue({ code: "custom", message: "bad or repeated path", path: [index, "path"] });
      seen.add(path);
    });
  });

export const StructureRequestSchema = z.strictObject({ files: SourceFilesSchema });

export const QuizRequestSchema = z.strictObject({
  files: SourceFilesSchema,
  seed: z.int().min(0).max(API_LIMITS.maxSeed).optional(),
  attempt: z.int().min(0).max(API_LIMITS.maxAttempt).optional(),
  decision: z.string().min(1).max(DECISION_LIMITS.maxPromptChars).optional(), // the latest DECISIONS.md entry (Task 13)
});

export const GradeRequestSchema = z.strictObject({
  item: QuizItemSchema.refine((item) => item.kind === "explain", { message: "item must be an explain question", path: ["kind"] }),
  answer: z.string().max(AI_LIMITS.maxAnswerChars),
});

export const SERVED_BY_QUIZ = ["gemini", "nvidia", "openrouter", "structural"] as const;
export const SERVED_BY_GRADE = ["gemini", "nvidia", "openrouter", "keyword"] as const;

const modelSchema = z.string().min(1).max(200);

export const StructureResponseSchema = z.object({ map: StructureMapSchema });

/** `questions` are checked one by one by `parseQuizResponse`, so one bad question does not sink the rest. */
export const QuizResponseSchema = z.object({
  questions: z.array(z.unknown()).max(API_LIMITS.maxQuestions),
  servedBy: z.enum(SERVED_BY_QUIZ),
  model: modelSchema.optional(),
});

export const GradeResponseSchema = z.object({
  score: z.number().min(0).max(1),
  feedback: z.string().max(AI_LIMITS.maxFeedbackChars),
  rough: z.boolean(),
  servedBy: z.enum(SERVED_BY_GRADE),
  model: modelSchema.optional(),
});

export type QuizResponse = { questions: QuizItem[]; servedBy: (typeof SERVED_BY_QUIZ)[number]; model?: string };
export type GradeResponse = z.infer<typeof GradeResponseSchema>;
