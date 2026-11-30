// Reading what the browser stored (browser storage) as untrusted text: review cards, the last result and the consent flag.
// Pure: it gets the stored string and returns checked data. Anything unreadable becomes "nothing stored", never an error.
import { ConsentSchema, LastResultSchema, ReviewCardSchema, STATE_LIMITS, STORED_LIMITS, SeanceStateSchema, emptyState } from "@seance/core";
import type { LastResult, ReviewCard, SeanceState } from "@seance/core";

export type { LastResult } from "@seance/core";

export const STORAGE_KEYS = {
  state: "seance:v1:state",
  lastResult: "seance:v1:last-result",
  consent: "seance:v1:consent",
} as const;

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** Parses JSON text; undefined when it is not JSON. */
function tryParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Review cards
// ---------------------------------------------------------------------------

export interface StoredLoad {
  state: SeanceState;
  status: "ok" | "empty" | "reset";
  /** Cards left out because they failed `ReviewCardSchema`. */
  dropped: number;
}

/** The review cards from `seance:v1:state`. Too big, not JSON or the wrong shape gives an empty state with status `reset`. */
export function parseStoredState(raw: string | null): StoredLoad {
  if (raw === null) return { state: emptyState(), status: "empty", dropped: 0 };
  const reset: StoredLoad = { state: emptyState(), status: "reset", dropped: 0 };
  if (byteLength(raw) > STATE_LIMITS.maxBytes) return reset;
  const json = tryParse(raw);
  if (json === undefined) return reset;
  const parsed = SeanceStateSchema.safeParse(json);
  if (!parsed.success) return reset;

  // Zod leaves a "__proto__" key out of its output (JSON.parse makes it an own key). Count it as dropped, not as lost.
  // Object.fromEntries (not `cards[key] = card`) so no key can ever replace the prototype of the cards object.
  const kept: [string, ReviewCard][] = [];
  const rawCards = (json as { cards: Record<string, unknown> }).cards;
  let dropped = Object.keys(rawCards).length - Object.keys(parsed.data.cards).length;
  for (const [key, value] of Object.entries(parsed.data.cards)) {
    const card = ReviewCardSchema.safeParse(value);
    if (card.success) kept.push([key, card.data]);
    else dropped += 1;
  }
  return { state: { schemaVersion: 1, cards: Object.fromEntries(kept) }, status: "ok", dropped };
}

// ---------------------------------------------------------------------------
// Last result
// ---------------------------------------------------------------------------

/** The last result from `seance:v1:last-result`, or undefined when it is missing or invalid. */
export function parseLastResult(raw: string | null): LastResult | undefined {
  if (raw === null || byteLength(raw) > STORED_LIMITS.maxLastResultBytes) return undefined;
  const parsed = LastResultSchema.safeParse(tryParse(raw));
  return parsed.success ? parsed.data : undefined;
}

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

/** The text stored when the user ticks "Don't ask again on this device". */
export function consentJson(now: Date): string {
  return JSON.stringify({ pastedCode: "dont-ask", at: now.toISOString() });
}

/** True only for a stored `{ pastedCode: "dont-ask", at }`; anything else counts as no consent. */
export function parseConsent(raw: string | null): boolean {
  if (raw === null || byteLength(raw) > STORED_LIMITS.maxConsentBytes) return false;
  return ConsentSchema.safeParse(tryParse(raw)).success;
}
