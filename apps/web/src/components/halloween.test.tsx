// Tests for the Halloween decorations: every one is hidden from assistive technology, cannot take focus, and uses no inline style.
// They render to a string with react-dom/server, so no DOM is needed.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Cobweb, Ghost, NightSky, Pumpkin } from "./halloween.js";
import { TopBar } from "./top-bar.js";

/** Every opening `<svg ...>` or `<div ...>` tag in the markup. */
const openTags = (html: string, name: string) => html.match(new RegExp(`<${name}[\\s>][^>]*>`, "g")) ?? [];

describe("Halloween decorations", () => {
  const pieces: [string, string][] = [
    ["Ghost (happy)", renderToStaticMarkup(<Ghost />)],
    ["Ghost (spooky)", renderToStaticMarkup(<Ghost mood="spooky" />)],
    ["Pumpkin", renderToStaticMarkup(<Pumpkin />)],
    ["Cobweb", renderToStaticMarkup(<Cobweb />)],
    ["NightSky", renderToStaticMarkup(<NightSky />)],
  ];

  for (const [name, html] of pieces) {
    it(`${name}: every svg is aria-hidden`, () => {
      const svgs = openTags(html, "svg");
      expect(svgs.length).toBeGreaterThan(0);
      for (const tag of svgs) expect(tag).toContain('aria-hidden="true"');
    });

    it(`${name}: has no text, controls, links, tab stops or inline styles`, () => {
      expect(html.replace(/<[^>]*>/g, "")).toBe("");
      expect(html).not.toMatch(/<(button|a|input|textarea|select)[\s>]/);
      expect(html).not.toContain("tabindex");
      expect(html).not.toContain("style=");
    });
  }

  it("NightSky: the root layer is aria-hidden and holds three bats and two cobwebs", () => {
    const html = renderToStaticMarkup(<NightSky />);
    expect(openTags(html, "div")[0]).toContain('aria-hidden="true"');
    expect(html.match(/class="bat /g)).toHaveLength(3);
    expect(html.match(/class="cobweb /g)).toHaveLength(2);
  });

  it("TopBar: the ghost next to the logo is aria-hidden and the logo text is unchanged", () => {
    const html = renderToStaticMarkup(<TopBar screen="summon" dueCount={2} onGo={() => {}} />);
    expect(openTags(html, "svg")[0]).toContain('aria-hidden="true"');
    expect(html).toContain(">Seance</p>");
    expect(html).toContain("Review (2)");
  });
});
