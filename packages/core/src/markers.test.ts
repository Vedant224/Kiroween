// Tests for marker blocks: example cases (E6) and property P5 (append keeps a prefix, replace touches only the body).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  AUTO_END,
  AUTO_START,
  RULES_END,
  RULES_START,
  appendBlock,
  findBlock,
  hasAutoSection,
  replaceBlockBody,
} from "./markers.js";
import * as publicApi from "./index.js";

const S = RULES_START;
const E = RULES_END;

describe("findBlock", () => {
  it("reports missing when there is no marker at all", () => {
    expect(findBlock("# Title\ntext\n", S, E)).toEqual({ state: "missing" });
    expect(findBlock("", S, E)).toEqual({ state: "missing" });
  });

  it("reports ok with the text between the markers, line breaks included", () => {
    const text = `before\n${S}\nrule\n${E}\nafter\n`;
    const block = findBlock(text, S, E);
    expect(block).toEqual({
      state: "ok",
      bodyStart: "before\n".length + S.length,
      bodyEnd: text.indexOf(E),
      body: "\nrule\n",
    });
  });

  it("reports malformed when the end comes before the start", () => {
    expect(findBlock(`${E}\n${S}\n`, S, E).state).toBe("malformed");
  });

  it("reports malformed for two pairs", () => {
    expect(findBlock(`${S}\na\n${E}\n${S}\nb\n${E}\n`, S, E).state).toBe("malformed");
  });

  it("reports malformed for a lone start or a lone end", () => {
    expect(findBlock(`${S}\nno end`, S, E).state).toBe("malformed");
    expect(findBlock(`no start\n${E}`, S, E).state).toBe("malformed");
  });

  it("reports malformed for two starts and one end", () => {
    expect(findBlock(`${S}${S}${E}`, S, E).state).toBe("malformed");
  });

  it("accepts an empty body", () => {
    expect(findBlock(`${S}${E}`, S, E)).toMatchObject({ state: "ok", body: "" });
  });
});

describe("appendBlock", () => {
  it("adds a blank line and the block after text that ends with a line break", () => {
    expect(appendBlock("# Mine\n", S, E, "x\n")).toBe(`# Mine\n\n${S}\nx\n${E}\n`);
  });

  it("adds the missing line break first when the text does not end with one", () => {
    expect(appendBlock("# Mine", S, E, "x\n")).toBe(`# Mine\n\n${S}\nx\n${E}\n`);
  });

  it("uses CRLF when the text already has CRLF", () => {
    expect(appendBlock("a\r\nb", S, E, "x\n")).toBe(`a\r\nb\r\n\r\n${S}\r\nx\r\n${E}\r\n`);
  });

  it("starts the block with a blank line for an empty text", () => {
    expect(appendBlock("", S, E, "x\n")).toBe(`\n${S}\nx\n${E}\n`);
  });

  it("throws RangeError when markers are already there", () => {
    expect(() => appendBlock(`${S}\n${E}\n`, S, E, "x\n")).toThrow(RangeError);
    expect(() => appendBlock(`${S}\n`, S, E, "x\n")).toThrow(RangeError);
  });
});

describe("replaceBlockBody", () => {
  it("replaces only the text between the markers", () => {
    const text = `top\n${S}\nold\n${E}\nbottom\n`;
    expect(replaceBlockBody(text, S, E, "\nnew\n")).toBe(`top\n${S}\nnew\n${E}\nbottom\n`);
  });

  it("throws RangeError unless the markers are well formed", () => {
    expect(() => replaceBlockBody("none", S, E, "x")).toThrow(RangeError);
    expect(() => replaceBlockBody(`${E}${S}`, S, E, "x")).toThrow(RangeError);
  });
});

describe("auto section markers (moved from index.ts)", () => {
  it("keeps the old marker text", () => {
    expect(AUTO_START).toBe("<!-- seance:auto:start -->");
    expect(AUTO_END).toBe("<!-- seance:auto:end -->");
  });

  it("hasAutoSection still finds a section only when start comes before end", () => {
    expect(hasAutoSection(`intro\n${AUTO_START}\nauto\n${AUTO_END}\noutro`)).toBe(true);
    expect(hasAutoSection(`${AUTO_END}\n${AUTO_START}`)).toBe(false);
    expect(hasAutoSection("no markers")).toBe(false);
  });

  it("is still exported from the package entry point", () => {
    expect(publicApi.hasAutoSection).toBe(hasAutoSection);
    expect(publicApi.AUTO_START).toBe(AUTO_START);
    expect(publicApi.AUTO_END).toBe(AUTO_END);
    expect(publicApi.RULES_START).toBe(RULES_START);
    expect(publicApi.appendBlock).toBe(appendBlock);
  });
});

// Texts and bodies made of ordinary characters plus line breaks; "<!--" cannot appear, so no accidental marker.
const arbPlain = fc.stringMatching(/^[a-zA-Z0-9 #\-\r\n]{0,40}$/);

describe("P5: append and replace", () => {
  it("append keeps the text as a prefix and gives an ok block with the same body", () => {
    fc.assert(
      fc.property(arbPlain, arbPlain, (text, body) => {
        const result = appendBlock(text, S, E, body);
        expect(result.startsWith(text)).toBe(true);
        const block = findBlock(result, S, E);
        expect(block.state).toBe("ok");
        if (block.state === "ok") {
          const eol = text.includes("\r\n") ? "\r\n" : "\n";
          const expectedBody = body.replaceAll("\r\n", "\n").replaceAll("\n", eol);
          expect(block.body).toBe(eol + expectedBody);
        }
      }),
    );
  });

  it("replace leaves the text outside the body unchanged and is idempotent", () => {
    fc.assert(
      fc.property(arbPlain, arbPlain, arbPlain, arbPlain, (before, oldBody, after, newBody) => {
        const text = before + S + oldBody + E + after;
        const once = replaceBlockBody(text, S, E, newBody);
        const block = findBlock(text, S, E);
        expect(block.state).toBe("ok");
        if (block.state !== "ok") return;
        expect(once.slice(0, block.bodyStart)).toBe(text.slice(0, block.bodyStart));
        expect(once.endsWith(text.slice(block.bodyEnd))).toBe(true);
        expect(findBlock(once, S, E)).toMatchObject({ state: "ok", body: newBody });
        expect(replaceBlockBody(once, S, E, newBody)).toBe(once);
      }),
    );
  });
});
