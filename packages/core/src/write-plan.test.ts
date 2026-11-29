// Tests for hashing and the file write decision: example cases (E5) and property P6 (hash ignores BOM and CRLF).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { contentHash, decideFileWrite, normaliseForHash, type Existing } from "./write-plan.js";
import { ManifestSchema, TEMPLATE_VERSION, type ManifestRecord } from "./seance-config.js";

function recordFor(content: string): ManifestRecord {
  return { kind: "file", hash: contentHash(content), template: "steering-project", templateVersion: TEMPLATE_VERSION };
}

describe("normaliseForHash and contentHash", () => {
  it("drops one leading BOM and turns CRLF into LF", () => {
    expect(normaliseForHash("\uFEFFa\r\nb\r\n")).toBe("a\nb\n");
  });

  it("drops every leading BOM and every CR run before an LF, so one pass is enough", () => {
    expect(normaliseForHash("\uFEFF\uFEFFx")).toBe("x");
    expect(normaliseForHash("a\r\r\nb")).toBe("a\nb");
    expect(normaliseForHash("a\rb")).toBe("a\rb"); // a lone CR (old Mac) is not a line ending we touch
    expect(normaliseForHash("mid\uFEFFdle")).toBe("mid\uFEFFdle"); // only a BOM at the very start goes
  });

  it("formats the hash as fnv1a32: plus 8 lowercase hex digits", () => {
    expect(contentHash("")).toBe("fnv1a32:811c9dc5"); // the FNV offset basis
    expect(contentHash("a")).toBe("fnv1a32:e40c292c"); // known FNV-1a test vector
    expect(contentHash("foobar")).toBe("fnv1a32:bf9cf968");
  });

  it("pads short hashes to 8 digits", () => {
    // Search a few inputs for a hash below 0x10000000 so the padStart path is really exercised.
    let found = "";
    for (let i = 0; i < 5000 && found === ""; i++) {
      const h = contentHash(`pad-${i}`);
      if (h.startsWith("fnv1a32:0")) found = h;
    }
    expect(found).toMatch(/^fnv1a32:0[0-9a-f]{7}$/);
  });
});

describe("decideFileWrite (E5)", () => {
  const file = (content: string): Existing => ({ type: "file", content });

  it("creates a file that does not exist, whatever the record says", () => {
    expect(decideFileWrite(undefined, undefined, "new")).toBe("create");
    expect(decideFileWrite(undefined, recordFor("old"), "new")).toBe("create");
  });

  it("skips a path that is not a regular readable file", () => {
    expect(decideFileWrite({ type: "other" }, undefined, "new")).toBe("skip-foreign");
    expect(decideFileWrite({ type: "other" }, recordFor("old"), "new")).toBe("skip-foreign");
  });

  it("skips a file the manifest has no record of", () => {
    expect(decideFileWrite(file("mine"), undefined, "new")).toBe("skip-foreign");
  });

  it("skips a file whose content no longer matches the record", () => {
    expect(decideFileWrite(file("edited by the user"), recordFor("as written"), "new")).toBe("skip-edited");
  });

  it("reports unchanged when the file matches the record and the new content is the same", () => {
    expect(decideFileWrite(file("same"), recordFor("same"), "same")).toBe("unchanged");
  });

  it("updates when the file matches the record and the new content differs", () => {
    expect(decideFileWrite(file("old"), recordFor("old"), "new")).toBe("update");
  });

  it("treats a CRLF checkout of the recorded LF content as unchanged", () => {
    const written = "line one\nline two\n";
    expect(decideFileWrite(file("line one\r\nline two\r\n"), recordFor(written), written)).toBe("unchanged");
  });

  it("treats a BOM added by an editor as unchanged", () => {
    expect(decideFileWrite(file("\uFEFFhello\n"), recordFor("hello\n"), "hello\n")).toBe("unchanged");
  });
});

describe("ManifestSchema", () => {
  const goodRecord = { kind: "file", hash: "fnv1a32:0123abcd", template: "hook-sync", templateVersion: 1 };

  it("accepts a valid manifest", () => {
    const manifest = { schemaVersion: 1, records: { ".kiro/hooks/seance-sync.json": goodRecord, "AGENTS.md#rules": { ...goodRecord, kind: "block" } } };
    expect(ManifestSchema.parse(manifest)).toEqual(manifest);
  });

  it("accepts an empty manifest", () => {
    expect(ManifestSchema.safeParse({ schemaVersion: 1, records: {} }).success).toBe(true);
  });

  it("rejects a bad hash prefix, uppercase hex and a wrong length", () => {
    for (const hash of ["sha256:0123abcd", "fnv1a32:0123ABCD", "fnv1a32:0123abc", "0123abcd"]) {
      const result = ManifestSchema.safeParse({ schemaVersion: 1, records: { "a.md": { ...goodRecord, hash } } });
      expect(result.success, hash).toBe(false);
    }
  });

  it("rejects 51 records and accepts 50", () => {
    const make = (n: number) => ({
      schemaVersion: 1,
      records: Object.fromEntries(Array.from({ length: n }, (_, i) => [`file-${i}.md`, goodRecord])),
    });
    expect(ManifestSchema.safeParse(make(50)).success).toBe(true);
    expect(ManifestSchema.safeParse(make(51)).success).toBe(false);
  });

  it("rejects another schema version, an unknown kind and a too-long key", () => {
    expect(ManifestSchema.safeParse({ schemaVersion: 2, records: {} }).success).toBe(false);
    expect(ManifestSchema.safeParse({ schemaVersion: 1, records: { "a.md": { ...goodRecord, kind: "dir" } } }).success).toBe(false);
    expect(ManifestSchema.safeParse({ schemaVersion: 1, records: { ["x".repeat(201)]: goodRecord } }).success).toBe(false);
  });

  it("rejects values that are not objects", () => {
    for (const value of [null, [], "text", 7]) expect(ManifestSchema.safeParse(value).success).toBe(false);
  });
});

describe("P6: hash ignores line endings and a BOM", () => {
  // fc.string() rarely makes \r or \n on its own, so mix them in with ordinary characters.
  const arbText = fc.array(fc.constantFrom("a", "b", " ", "\n", "\r", "\r\n", "\uFEFF"), { maxLength: 30 }).map((parts) => parts.join(""));

  it("gives the same hash for a text and the copy with every \\n turned into \\r\\n", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), arbText), (text) => {
        expect(contentHash(text.replaceAll("\n", "\r\n"))).toBe(contentHash(text));
      }),
    );
  });

  it("gives the same hash with or without a leading BOM", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), arbText), (text) => {
        expect(contentHash("\uFEFF" + text)).toBe(contentHash(text));
      }),
    );
  });

  it("normaliseForHash is idempotent", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), arbText), (text) => {
        const once = normaliseForHash(text);
        expect(normaliseForHash(once)).toBe(once);
      }),
    );
  });
});
