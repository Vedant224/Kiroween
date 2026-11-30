// Tests for the screen guard: example X15 and property W11.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createScreenGuard } from "./screen-guard.js";

describe("createScreenGuard", () => {
  it("X15: a ticket stays current until the screen changes", () => {
    const guard = createScreenGuard("summon");
    const ticket = guard.ticket();
    guard.move("summon");
    expect(guard.isCurrent(ticket)).toBe(true);
    guard.move("review");
    expect(guard.isCurrent(ticket)).toBe(false);
  });

  it("X15: moving away and back still makes the ticket old", () => {
    const guard = createScreenGuard("summon");
    const ticket = guard.ticket();
    guard.move("project");
    guard.move("summon");
    expect(guard.isCurrent(ticket)).toBe(false);
    expect(guard.isCurrent(guard.ticket())).toBe(true);
  });

  it("W11: isCurrent is true exactly when no move changed the screen", () => {
    const arbScreen = fc.constantFrom("summon", "map", "quiz", "results", "review", "project");
    fc.assert(
      fc.property(arbScreen, fc.array(arbScreen, { maxLength: 12 }), (start, moves) => {
        const guard = createScreenGuard<string>(start);
        const ticket = guard.ticket();
        let screen = start;
        let changed = false;
        for (const next of moves) {
          guard.move(next);
          if (next !== screen) changed = true;
          screen = next;
        }
        expect(guard.isCurrent(ticket)).toBe(!changed);
      }),
    );
  });
});
