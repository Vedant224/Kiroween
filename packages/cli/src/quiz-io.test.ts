// Tests for quiz-io: reading the state and gate, and saving with one merge retry. Real temporary folders, no git, no network.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { STATE_LIMITS, emptyState, type SeanceState } from "@seance/core";
import { REAL_WRITE_OPS } from "./init-fs.js";
import { readGate, readState, saveWithRetry } from "./quiz-io.js";
import { makeTempDir } from "./test-support/quiz-fixtures.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function temp(): Promise<string> {
  const dir = await makeTempDir("seance-quiz-io-");
  dirs.push(dir);
  return dir;
}
async function put(dir: string, path: string, content: string | Buffer): Promise<void> {
  await mkdir(join(dir, ...path.split("/").slice(0, -1)), { recursive: true });
  await writeFile(join(dir, ...path.split("/")), content);
}
const STATE = ".seance/state.json";
const card = { ease: 2.5, interval: 1, repetitions: 1, dueAt: "2026-12-01" };
const withCount = (n: number) => (state: SeanceState): SeanceState => ({ ...state, counter: n });

describe("readState", () => {
  it("treats a missing file as an empty state", async () => {
    expect(await readState(await temp())).toEqual({ ok: true, state: emptyState(), text: undefined });
  });
  it("reads a valid file and keeps its text and unknown keys", async () => {
    const dir = await temp();
    const text = JSON.stringify({ schemaVersion: 1, cards: { "a:1": card }, extra: 5 });
    await put(dir, STATE, text);
    const read = await readState(dir);
    expect(read).toMatchObject({ ok: true, text });
    if (read.ok) expect(read.state).toMatchObject({ extra: 5, cards: { "a:1": card } });
  });
  it("rejects invalid JSON, a failing schema, a Latin-1 file and a folder", async () => {
    const dir = await temp();
    await put(dir, STATE, "{");
    expect(await readState(dir)).toEqual({ ok: false });
    await put(dir, STATE, JSON.stringify({ schemaVersion: 2, cards: {} }));
    expect(await readState(dir)).toEqual({ ok: false });
    await put(dir, STATE, Buffer.from([0x7b, 0x22, 0xe9, 0x22, 0x7d]));
    expect(await readState(dir)).toEqual({ ok: false });
    const other = await temp();
    await mkdir(join(other, ".seance", "state.json"), { recursive: true });
    expect(await readState(other)).toEqual({ ok: false });
  });
});

describe("readGate", () => {
  const config = (gate: unknown) => JSON.stringify({ schemaVersion: 1, answers: {}, targets: ["kiro"], gate, dependencyGuard: { allow: [] }, createdWith: "0.0.0" });
  it("uses soft 0.7 silently when the config is missing", async () => {
    expect(await readGate(await temp())).toEqual({ mode: "soft", passMark: 0.7 });
  });
  it("reads mode and pass mark from a valid config", async () => {
    const dir = await temp();
    await put(dir, ".seance/config.json", config({ mode: "strict", passMark: 0.8 }));
    expect(await readGate(dir)).toEqual({ mode: "strict", passMark: 0.8 });
  });
  it("warns and uses soft for an invalid config", async () => {
    const dir = await temp();
    await put(dir, ".seance/config.json", config({ mode: "loud", passMark: 0.8 }));
    expect(await readGate(dir)).toEqual({ mode: "soft", passMark: 0.7, warning: ".seance/config.json is invalid (gate.mode); using gate soft" });
    await put(dir, ".seance/config.json", "nope");
    expect((await readGate(dir)).warning).toContain("not JSON");
  });
});

describe("saveWithRetry", () => {
  async function setup(): Promise<{ dir: string; read: Awaited<ReturnType<typeof readState>> & { ok: true } }> {
    const dir = await temp();
    await put(dir, STATE, JSON.stringify({ schemaVersion: 1, cards: {} }, null, 2) + "\n");
    const read = await readState(dir);
    if (!read.ok) throw new Error("setup failed");
    return { dir, read };
  }
  const stateOf = async (dir: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(dir, STATE), "utf8")) as Record<string, unknown>;

  it("writes when the file is unchanged", async () => {
    const { dir, read } = await setup();
    expect(await saveWithRetry(dir, read, withCount(1))).toBe("written");
    expect((await stateOf(dir))["counter"]).toBe(1);
  });
  it("creates the file and folder when the state was missing", async () => {
    const dir = await temp();
    const read = await readState(dir);
    if (!read.ok) throw new Error("setup failed");
    expect(await saveWithRetry(dir, read, withCount(2))).toBe("written");
    expect((await stateOf(dir))["counter"]).toBe(2);
  });
  it("merges once when the file changed before the first write", async () => {
    const { dir, read } = await setup();
    let edits = 0;
    const ops = {
      writeFile: async (path: string, content: string) => {
        if (edits === 0) {
          edits += 1;
          await writeFile(join(dir, STATE), JSON.stringify({ schemaVersion: 1, cards: { "a:1": card }, edited: true }) + "\n");
        }
        await REAL_WRITE_OPS.writeFile(path, content);
      },
    };
    expect(await saveWithRetry(dir, read, withCount(3), ops)).toBe("written");
    const saved = await stateOf(dir);
    expect(saved).toMatchObject({ counter: 3, edited: true, cards: { "a:1": card } });
  });
  it("gives conflict when the file changes on both tries or becomes invalid", async () => {
    const { dir, read } = await setup();
    let edits = 0;
    const always = {
      writeFile: async (path: string, content: string) => {
        edits += 1;
        await writeFile(join(dir, STATE), JSON.stringify({ schemaVersion: 1, cards: {}, edit: edits }) + "\n");
        await REAL_WRITE_OPS.writeFile(path, content);
      },
    };
    expect(await saveWithRetry(dir, read, withCount(4), always)).toBe("conflict");
    expect(edits).toBe(2);
    const second = await setup();
    const breaking = { writeFile: async (path: string, content: string) => { await writeFile(join(second.dir, STATE), "{"); await REAL_WRITE_OPS.writeFile(path, content); } };
    expect(await saveWithRetry(second.dir, second.read, withCount(5), breaking)).toBe("conflict");
  });
  it("throws a coded error on a failed rename and leaves no temp file", async () => {
    const { dir, read } = await setup();
    const ops = { rename: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } };
    await expect(saveWithRetry(dir, read, withCount(6), ops)).rejects.toMatchObject({ code: "EACCES" });
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
  it("throws when the new state breaks the schema", async () => {
    const { dir, read } = await setup();
    await expect(saveWithRetry(dir, read, (s) => ({ ...s, cards: { bad: { ease: 0 } } }) as unknown as SeanceState)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
  it("refuses a state over 256 KB and leaves the file as it was (changed after review)", async () => {
    const { dir, read } = await setup();
    const before = await readFile(join(dir, STATE), "utf8");
    await expect(saveWithRetry(dir, read, (s) => ({ ...s, filler: "x".repeat(STATE_LIMITS.maxBytes) }))).rejects.toMatchObject({ code: "STATE_TOO_LARGE" });
    expect(await readFile(join(dir, STATE), "utf8")).toBe(before);
    expect(await readdir(join(dir, ".seance"))).toEqual(["state.json"]);
  });
});
