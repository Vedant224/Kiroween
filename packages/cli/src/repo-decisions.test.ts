// Checks Seance's own DECISIONS.md at the repo root: it parses with the product's parser and has an entry for Tasks 1 to 9 (Task 13).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DECISION_FIELDS, hasChoice, parseDecisionLog } from "@seance/core";

const REPO_DECISIONS = fileURLToPath(new URL("../../../DECISIONS.md", import.meta.url));

describe("the repo's own DECISIONS.md", () => {
  it("parses, has the entries of Tasks 1 to 9 in order, and every entry has all six fields and a choice", async () => {
    const log = parseDecisionLog(await readFile(REPO_DECISIONS, "utf8"));
    expect(log.total).toBeGreaterThanOrEqual(9);
    expect(log.entries.slice(0, 9).map((entry) => entry.task)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    for (const entry of log.entries) {
      for (const field of DECISION_FIELDS) expect(entry.fields[field], `Task ${entry.task} ${field}`).toBeDefined();
      expect(hasChoice(entry), `Task ${entry.task}`).toBe(true);
      expect(entry.date, `Task ${entry.task}`).toMatch(/^2026-(11-(2[6-9]|30)|12-\d{2})$/);
    }
  });
  it("lists the dates in non-decreasing order for Tasks 1 to 9 (Nov 26 to Nov 30)", async () => {
    const log = parseDecisionLog(await readFile(REPO_DECISIONS, "utf8"));
    const dates = log.entries.slice(0, 9).map((entry) => entry.date);
    expect(dates).toEqual([...dates].sort());
    expect(dates[0]).toBe("2026-11-26");
    expect(dates[8]).toBe("2026-11-30");
  });
});
