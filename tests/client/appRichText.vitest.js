import { afterEach, describe, expect, it, vi } from "vitest";
import { stylesOf } from "./componentStyles.js";
import { renderedWithPresses, pressOf } from "./ssrPresses.js";
import { renderAppText } from "../../src/components/mercbot/richText.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";

// An app's words without CSS (D-334): a text part in Markdown, through the chat's own renderer held to a safe subset
// (paragraphs, bold, italic, https, mailto and tel links, lists, inline code and code blocks; no HTML, no pictures), a
// muted text, a callout and a block of code with Copy. Colours are the theme's Material 3 roles.
const runtime = { dialogs: {}, loading: new Set(), evaluate: (setting) => setting };
const draw = async (node) => renderedWithPresses(AppNode, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
const html = async (node) => (await draw(node)).html;
const words = (drawn) => drawn.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
/** The declarations of the rule whose selector is `selector`. */
function rule(css, selector) {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find(([, selectors]) => selectors.split(",").some((one) => one.replace(/\s+/gu, " ").trim() === selector));
  return found ? Object.fromEntries(found[2].split(";").map((line) => line.split(":").map((piece) => piece.trim())).filter(([name, value]) => name && value).map(([name, ...value]) => [name, value.join(":")])) : null;
}
const role = (name) => `rgb(var(--v-theme-${name}))`;

afterEach(() => vi.unstubAllGlobals());

describe("an app's Markdown", () => {
  it("renders paragraphs, bold, italic, links, lists and inline code", () => {
    expect(renderAppText("Water **ferns** _twice_, see [the guide](https://example.com/g).\n\n- Monday\n1. `mist`")).toBe(
      `<p>Water <strong>ferns</strong> <em>twice</em>, see ${link("https://example.com/g", "the guide")}.</p>\n<ul>\n<li>Monday</li>\n</ul>\n<ol>\n<li><code>mist</code></li>\n</ol>\n`
    );
  });

  it("renders a code block as the chat's", () => {
    expect(renderAppText("```\nnpm start\n```")).toBe('<pre class="mb-code"><code>npm start</code></pre>');
  });

  it("links mailto and tel addresses", () => {
    expect(renderAppText("[Mail](mailto:a@example.com) [Call](tel:+61400000000)")).toBe(
      `<p>${link("mailto:a@example.com", "Mail")} ${link("tel:+61400000000", "Call")}</p>\n`
    );
  });

  it("shows a <script> as words", () => {
    expect(renderAppText("<script>alert(1)</script>")).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n");
  });

  it("shows a javascript: link, and an http: one, as words", () => {
    expect(renderAppText("[run](javascript:alert(1)) [site](http://example.com)")).toBe("<p>[run](javascript:alert(1)) [site](http://example.com)</p>\n");
  });

  it("shows a picture as words, loading nothing", () => {
    expect(renderAppText("![logo](https://example.com/logo.png)")).toBe("<p>![logo](https://example.com/logo.png)</p>\n");
  });

  it("makes no headings, quotes or tables", () => {
    expect(renderAppText("# Big\n\n> quoted")).toBe("<p># Big</p>\n<p>&gt; quoted</p>\n");
  });
});

describe("a text part", () => {
  it("in Markdown is drawn as its rendered words, in reading text", async () => {
    expect(await html({ type: "text", format: "markdown", value: "Hi **there** <script>x</script>" })).toContain(
      '<div class="app-markdown app-text--body mb-text-14"><p>Hi <strong>there</strong> &lt;script&gt;x&lt;/script&gt;</p>\n</div>'
    );
  });

  it("muted is drawn in on-surface-variant", async () => {
    expect(await html({ type: "text", value: "An hour ago", tone: "muted" })).toContain('<span class="app-text--body mb-text-14 app-text--muted">An hour ago</span>');
    expect(rule(stylesOf("components/apps/AppNode.vue"), ".app-text--muted")).toEqual({ color: role("on-surface-variant") });
  });

  it("saved before format and tone is drawn as before", async () => {
    expect(await html({ type: "text", value: "Notes" })).toContain('<span class="app-text--body mb-text-14">Notes</span>');
  });
});

describe("a callout", () => {
  it("is drawn in its tone's container with its own icon and its words", async () => {
    const drawn = await html({ type: "callout", tone: "warning", icon: "clock", value: "Shut on Sundays" });
    expect(drawn).toContain('class="app-callout app-callout--warning"');
    expect(words(drawn)).toBe("Shut on Sundays");
    const css = stylesOf("components/apps/AppCallout.vue");
    expect(rule(css, ".app-callout--warning")).toEqual({ background: role("warning-container"), color: role("on-warning-container") });
    expect(rule(css, ".app-callout--neutral")).toEqual({ background: role("surface-container-high"), color: role("on-surface") });
  });

  it("holds its parts", async () => {
    const drawn = await html({ type: "callout", content: [{ type: "text", value: "Ready?" }, { type: "chip", value: "New" }] });
    expect(drawn).toContain('class="app-callout app-callout--primary"');
    expect(words(drawn)).toBe("Ready? New");
  });
});

describe("a code part", () => {
  it("is drawn in monospace, with its language and a Copy button", async () => {
    const drawn = await html({ type: "code", value: "npm start", language: "shell" });
    expect(drawn).toContain('<pre class="mb-code app-code__block"><code>npm start</code></pre>');
    expect(words(drawn)).toBe("shell Copy npm start");
  });

  it("copies its code, then says Copied", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { drawn } = await draw({ type: "code", value: "npm start" });
    await pressOf(drawn, "VBtn", "Copy the code")();
    expect(writeText).toHaveBeenCalledWith("npm start");
    expect(drawn.find((each) => each.name === "AppCode").setup.copied).toBe(true);
  });
});
