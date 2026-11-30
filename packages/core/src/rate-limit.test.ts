// Tests for rate-limit.ts: examples E1 and E2, bad rules, and properties P3 (limiter) and P4 (rateKey).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { HOSTED_RATE_RULES, RATE_MAX_KEYS, createRateLimiter, rateKey } from "./rate-limit.js";

describe("rateKey examples (E1)", () => {
  it("keeps IPv4, drops leading zeros and spaces", () => {
    expect(rateKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateKey(" 203.0.113.007 ")).toBe("203.0.113.7");
  });

  it("reads an IPv4-mapped IPv6 address as IPv4", () => {
    expect(rateKey("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });

  it("cuts IPv6 to its /64 prefix", () => {
    expect(rateKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(rateKey("2001:DB8::1")).toBe("2001:db8:0:0::/64");
    expect(rateKey("[fe80::1%eth0]")).toBe("fe80:0:0:0::/64");
    expect(rateKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("gives unknown for anything unreadable", () => {
    for (const bad of ["256.1.1.1", "1::2::3", "", "   ", undefined, "hello", "1.2.3", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "g::1", "x".repeat(101), ":::"]) {
      expect(rateKey(bad)).toBe("unknown");
    }
  });
});

describe("createRateLimiter examples (E2)", () => {
  it("counts per key inside a window and tells when to retry", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
    expect(limiter.check("a", 0)).toEqual({ allowed: true, remaining: 1, retryAfterSec: 0 });
    expect(limiter.check("a", 1_000)).toEqual({ allowed: true, remaining: 0, retryAfterSec: 0 });
    expect(limiter.check("a", 2_000)).toEqual({ allowed: false, remaining: 0, retryAfterSec: 58 });
    expect(limiter.check("b", 2_000).allowed).toBe(true);
    expect(limiter.check("a", 59_999)).toEqual({ allowed: false, remaining: 0, retryAfterSec: 1 });
    expect(limiter.check("a", 60_000)).toEqual({ allowed: true, remaining: 1, retryAfterSec: 0 });
  });

  it("drops the oldest key when there are more than maxKeys", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 }, { maxKeys: 2 });
    limiter.check("a", 0);
    limiter.check("b", 0);
    limiter.check("c", 0);
    expect(limiter.size()).toBe(2);
    expect(limiter.check("a", 1).remaining).toBe(1);
  });

  it("starts a new window when the clock goes back", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    limiter.check("a", 100_000);
    expect(limiter.check("a", 50_000).allowed).toBe(true);
  });

  it("throws RangeError for a bad rule or maxKeys", () => {
    expect(() => createRateLimiter({ limit: 0, windowMs: 60_000 })).toThrow(RangeError);
    expect(() => createRateLimiter({ limit: 1.5, windowMs: 60_000 })).toThrow(RangeError);
    expect(() => createRateLimiter({ limit: 1, windowMs: 999 })).toThrow(RangeError);
    expect(() => createRateLimiter({ limit: 1, windowMs: Number.NaN })).toThrow(RangeError);
    expect(() => createRateLimiter({ limit: 1, windowMs: 1_000 }, { maxKeys: 0 })).toThrow(RangeError);
  });

  it("has the D2 numbers", () => {
    expect(HOSTED_RATE_RULES).toEqual({
      structure: { limit: 60, windowMs: 600_000 },
      quiz: { limit: 20, windowMs: 600_000 },
      grade: { limit: 60, windowMs: 600_000 },
    });
    expect(RATE_MAX_KEYS).toBe(5_000);
  });
});

describe("P3: limiter properties", () => {
  const arbRun = fc.record({
    limit: fc.integer({ min: 1, max: 10 }),
    windowSec: fc.integer({ min: 1, max: 120 }),
    keys: fc.array(fc.constantFrom("k1", "k2", "k3", "k4", "k5"), { minLength: 1, maxLength: 60 }),
    steps: fc.array(fc.integer({ min: 0, max: 40_000 }), { minLength: 60, maxLength: 60 }),
    maxKeys: fc.integer({ min: 1, max: 5 }),
  });

  it("allows at most `limit` checks per key and window, allows every check that has room, and keeps size and retryAfterSec in range", () => {
    fc.assert(
      fc.property(arbRun, ({ limit, windowSec, keys, steps, maxKeys }) => {
        const windowMs = windowSec * 1_000;
        const roomy = createRateLimiter({ limit, windowMs }); // no eviction with 5 keys
        const small = createRateLimiter({ limit, windowMs }, { maxKeys });
        const allowedAt = new Map<string, number[]>();
        // Reference model (changed after review): a key's window starts at its first check and lasts windowMs; a check is allowed
        // exactly when fewer than `limit` allowed checks fell in the window so far. A limiter that always denies fails this.
        const windows = new Map<string, { start: number; allowed: number }>();
        let now = 0;
        keys.forEach((key, i) => {
          now += steps[i] ?? 0;
          let window = windows.get(key);
          if (window === undefined || now >= window.start + windowMs) {
            window = { start: now, allowed: 0 };
            windows.set(key, window);
          }
          const hasRoom = window.allowed < limit;
          if (hasRoom) window.allowed += 1;
          const decision = roomy.check(key, now);
          expect(decision.allowed).toBe(hasRoom);
          if (decision.allowed) allowedAt.set(key, [...(allowedAt.get(key) ?? []), now]);
          else {
            expect(decision.retryAfterSec).toBeGreaterThanOrEqual(1);
            expect(decision.retryAfterSec).toBeLessThanOrEqual(Math.ceil(windowMs / 1000));
          }
          const other = small.check(key, now);
          if (!other.allowed) expect(other.retryAfterSec).toBeLessThanOrEqual(Math.ceil(windowMs / 1000));
          expect(small.size()).toBeLessThanOrEqual(maxKeys);
        });
        for (const times of allowedAt.values()) {
          let start = -Infinity;
          let count = 0;
          for (const t of times) {
            if (t >= start + windowMs) {
              start = t;
              count = 0;
            }
            count += 1;
            expect(count).toBeLessThanOrEqual(limit);
          }
        }
      }),
    );
  });
});

describe("P4: rateKey properties", () => {
  const hexGroup = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));
  const eightGroups = fc.array(hexGroup, { minLength: 8, maxLength: 8 });
  const octet = fc.integer({ min: 0, max: 255 });

  it("never throws and always returns unknown, a dotted IPv4 or a /64 key", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 120 }), fc.constant(undefined), fc.stringMatching(/^[0-9a-fA-F:.%\[\]]{0,60}$/)), (ip) => {
        const key = rateKey(ip);
        expect(key === "unknown" || /^\d{1,3}(\.\d{1,3}){3}$/.test(key) || key.endsWith("::/64")).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("two IPv6 addresses with the same first 64 bits share a key", () => {
    fc.assert(
      fc.property(eightGroups, eightGroups, (a, b) => {
        const second = [...a.slice(0, 4), ...b.slice(4)];
        expect(rateKey(a.join(":"))).toBe(rateKey(second.join(":")));
        expect(rateKey(a.join(":")).endsWith("::/64")).toBe(true);
      }),
    );
  });

  it("an IPv4 and its IPv4-mapped IPv6 form share a key", () => {
    fc.assert(
      fc.property(octet, octet, octet, octet, (a, b, c, d) => {
        const v4 = `${a}.${b}.${c}.${d}`;
        expect(rateKey(`::ffff:${v4}`)).toBe(rateKey(v4));
        expect(rateKey(v4)).toBe(v4);
      }),
    );
  });
});
