// A fixed-window rate limiter and the client key for it (Task 8). Pure: the caller passes the time in,
// so tests need no clock. The hosted API keeps one limiter per function instance in memory.

export interface RateRule {
  /** Requests allowed per window; a whole number of at least 1. */
  limit: number;
  /** Window length in milliseconds; a whole number of at least 1 000. */
  windowMs: number;
}

export interface RateDecision {
  allowed: boolean;
  remaining: number;
  /** Whole seconds until the window ends; 0 when the request is allowed. */
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string, nowMs: number): RateDecision;
  size(): number;
}

/** Limits per client key and function instance (D2, decided by Vedant Nov 30): 10-minute windows. */
export const HOSTED_RATE_RULES: { structure: RateRule; quiz: RateRule; grade: RateRule } = {
  structure: { limit: 60, windowMs: 600_000 },
  quiz: { limit: 20, windowMs: 600_000 },
  grade: { limit: 60, windowMs: 600_000 },
};

/** Most client keys one limiter remembers; the oldest key is dropped first. */
export const RATE_MAX_KEYS = 5_000;

function checkWholeNumber(name: string, value: number, min: number): void {
  if (!Number.isInteger(value) || value < min) throw new RangeError(`${name} must be a whole number of at least ${min}`);
}

/** Makes a limiter. Throws RangeError for a bad rule or `maxKeys`. */
export function createRateLimiter(rule: RateRule, options: { maxKeys?: number } = {}): RateLimiter {
  const maxKeys = options.maxKeys ?? RATE_MAX_KEYS;
  checkWholeNumber("limit", rule?.limit, 1);
  checkWholeNumber("windowMs", rule?.windowMs, 1_000);
  checkWholeNumber("maxKeys", maxKeys, 1);
  const { limit, windowMs } = rule;
  // A Map keeps insertion order, so the first entry is the oldest key.
  const entries = new Map<string, { start: number; count: number }>();
  return {
    check(key, nowMs) {
      let entry = entries.get(key);
      if (entry === undefined || nowMs >= entry.start + windowMs || nowMs < entry.start) {
        entries.delete(key);
        entry = { start: nowMs, count: 0 };
        entries.set(key, entry);
        while (entries.size > maxKeys) {
          const oldest = entries.keys().next().value;
          if (oldest === undefined) break;
          entries.delete(oldest);
        }
      }
      if (entry.count < limit) {
        entry.count += 1;
        return { allowed: true, remaining: limit - entry.count, retryAfterSec: 0 };
      }
      // A denied request is not counted.
      return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((entry.start + windowMs - nowMs) / 1000)) };
    },
    size: () => entries.size,
  };
}

const MAX_IP_CHARS = 100;
const UNKNOWN_KEY = "unknown";

/** `a.b.c.d` with each part 0..255 gives the four numbers joined by dots ("010" becomes "10"); anything else gives undefined. */
function ipv4Key(text: string): string | undefined {
  const parts = text.split(".");
  if (parts.length !== 4) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const n = Number(part);
    if (n > 255) return undefined;
    numbers.push(n);
  }
  return numbers.join(".");
}

function groupsOf(text: string): string[] | undefined {
  if (text === "") return [];
  const groups = text.split(":");
  return groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group)) ? groups : undefined;
}

/** Eight hex groups (at most one `::`) give the first four groups plus `::/64`; anything else gives undefined. */
function ipv6Key(text: string): string | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const head = groupsOf(halves[0] ?? "");
  const tail = halves.length === 2 ? groupsOf(halves[1] ?? "") : [];
  if (head === undefined || tail === undefined) return undefined;
  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return undefined;
    groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return undefined;
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}

/**
 * The key a client is counted under. IPv4 stays as it is, an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) becomes the IPv4,
 * IPv6 is cut to its /64 prefix, and anything else (missing, unreadable, too long) is `unknown`. Never throws.
 */
export function rateKey(ip: string | undefined): string {
  if (typeof ip !== "string") return UNKNOWN_KEY;
  let text = ip.trim();
  if (text === "" || text.length > MAX_IP_CHARS) return UNKNOWN_KEY;
  text = text.replace(/%[^\]]*/, "");
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const mapped = /^::ffff:(.+)$/i.exec(text);
  return ipv4Key(mapped?.[1] ?? text) ?? ipv6Key(text) ?? UNKNOWN_KEY;
}
