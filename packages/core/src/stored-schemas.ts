// Zod schemas for the two small values the web app keeps in localStorage: the last quiz result and the consent flag.
// Strict (unknown keys fail). The byte caps apply to the raw text, so the reader checks them before it parses.
import { z } from "zod";
import { SERVED_BY_QUIZ } from "./api-schemas.js";

export const STORED_LIMITS = { maxLastResultBytes: 2_048, maxConsentBytes: 1_024 } as const;

/** ISO UTC date-time such as `2026-11-30T10:00:00.000Z` that `Date.parse` accepts. */
const IsoUtcSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/)
  .refine((value) => !Number.isNaN(Date.parse(value)));

export const LastResultSchema = z.strictObject({
  /** ISO UTC time of the run. */
  at: IsoUtcSchema,
  /** 0 to 1. */
  score: z.number().min(0).max(1),
  understood: z.boolean(),
  servedBy: z.enum(SERVED_BY_QUIZ),
  model: z.string().min(1).max(200).optional(),
  /** True when the questions were built in the browser. */
  local: z.boolean(),
  questions: z.number().int().min(1).max(10),
  missed: z.number().int().min(0).max(10),
  source: z.enum(["demo", "paste"]),
});
export type LastResult = z.infer<typeof LastResultSchema>;

export const ConsentSchema = z.strictObject({
  pastedCode: z.literal("dont-ask"),
  at: IsoUtcSchema,
});
