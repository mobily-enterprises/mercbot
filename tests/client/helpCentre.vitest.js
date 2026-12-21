import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { rule, stylesOf } from "./componentStyles.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// The help centre (/help): its search's results are reached from the keyboard as well as the mouse, and Copy for AI
// says when the browser refused the copy. The pages are Mercbot's own help/ files; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const pushed = vi.hoisted(() => []);
vi.mock("vue-router", async () => {
  const { RouterLinkAnchor } = await import("./routerLinkAnchor.js");
  return {
    useRoute: () => route,
    useRouter: () => ({ push: (to) => pushed.push(to) }),
    RouterLink: RouterLinkAnchor
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

const key = (name) => ({ key: name, preventDefault: vi.fn() });
/** HelpCentre.vue's source, whose styles the client tests can't draw. */
const SOURCE = readFileSync(new URL("../../src/components/help/HelpCentre.vue", import.meta.url), "utf8");

/** The help centre, once its page's text has come. */
async function opened() {
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title: "", getElementById: () => null });
  const page = bareMount(HelpCentre);
  await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
  return page;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the help centre's search", () => {
  it("moves through the results with the arrow keys, and Enter opens the one chosen", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.length).toBeGreaterThan(2));
    expect(page.setup.results.slice(0, 2).map((entry) => entry.slug)).toEqual(["files", "troubleshooting"]);
    expect(page.setup.active).toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    expect(page.setup.active).toBe(1);
    page.setup.searchKey(key("ArrowUp"));
    page.setup.searchKey(key("ArrowUp"));
    expect(page.setup.active, "Up from the first stays on it").toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    pushed.length = 0;
    page.setup.searchKey(key("Enter"));
    expect(pushed).toEqual(["/help/troubleshooting"]);
    expect(page.setup.query).toBe("");
    page.unmount();
  });

  it("clears the search on Escape, which closes its results", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.length).toBeGreaterThan(0));
    page.setup.searchKey(key("Escape"));
    expect([page.setup.query, page.setup.results]).toEqual(["", []]);
    page.unmount();
  });
});

describe("Copy for AI", () => {
  /** The help centre's HTML once its page's text has come and Copy for AI was pressed, the browser refusing, after `then`. */
  async function refusedCopy(then = () => {}) {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("Document is not focused."); } } });
    const { html } = await rendered(HelpCentre, {}, async (setup) => {
      await vi.waitFor(() => expect(setup.raw).not.toBe(""));
      vi.useFakeTimers();
      await setup.copyForAi();
      await then();
    });
    return html;
  }

  it("says Couldn't copy on its button when the browser refuses, rather than nothing", async () => {
    const html = await refusedCopy();
    expect([buttonNamed(html, "Couldn't copy") !== null, buttonNamed(html, "Copy for AI")]).toEqual([true, null]);
  });

  it("keeps saying Couldn't copy until 2 seconds have passed", async () => {
    const html = await refusedCopy(() => vi.advanceTimersByTime(1999));
    expect(buttonNamed(html, "Couldn't copy") !== null).toBe(true);
  });

  it("offers Copy for AI again 2 seconds after it couldn't copy", async () => {
    const html = await refusedCopy(() => vi.advanceTimersByTime(2000));
    expect([buttonNamed(html, "Copy for AI") !== null, buttonNamed(html, "Couldn't copy")]).toEqual([true, null]);
  });
});

describe("the help centre on a phone", () => {
  // Help opens in a tab of its own (the account menu's Help centre), where a phone has no Back to Mercbot: its bar keeps
  // Open Mercbot at every width, and on a phone the brand shows its picture alone, so the search still fits (UX pass).
  it("keeps Open Mercbot in its bar, the way back from the tab help opens in, and only the brand's name makes room", async () => {
    const { default: postcss } = await import("postcss");
    const css = /<style scoped>([\s\S]*?)<\/style>/u.exec(SOURCE)?.[1] || "";
    const hidden = [];
    postcss.parse(css).walkAtRules("media", (media) => media.walkDecls("display", (decl) => {
      if (decl.value === "none") hidden.push(decl.parent.selector);
    }));
    const phone = [];
    postcss.parse(css).walkAtRules("media", (media) => {
      if (media.params.includes("599px")) media.walkRules((rule) => phone.push(rule.selector));
    });
    expect([hidden, phone.includes(".mb-help__brand-name"), SOURCE.includes('<span class="mb-help__brand-name">Mercbot help</span>')])
      .toEqual([[".mb-help__outline"], true, true]);
  });
});

// What a page shows (docs/ui-style.md, section 6, rich text; UI pass): its outline names each heading as the page draws
// it, code without Markdown's backticks and quotes curled as in the text; code in the text breaks after its own
// punctuation (an underscore, a dot, a slash) rather than inside a word, in a table's narrow cell too; and a quote has a
// 2px outline-variant rule at its left, as a bot's reply draws one.
describe("a help page", () => {
  it("names its headings in the outline as the page draws them", async () => {
    route.params.slug = "own-copy";
    const page = await opened();
    const texts = page.setup.outline.map((item) => item.text);
    expect(texts).toContain("The mercbot command");
    expect(texts).toContain("What it’s made of");
    expect(texts.filter((text) => /[`'"]/u.test(text))).toEqual([]);
    expect(page.setup.outline.find((item) => item.text === "The mercbot command").id).toBe("the-mercbot-command");
    page.unmount();
    route.params.slug = "files";
  });

  it("breaks its code after an underscore, a dot or a slash, never inside a word", async () => {
    route.params.slug = "own-copy";
    const page = await opened();
    expect(page.setup.html).toContain("<code>APP_<wbr>PUBLIC_<wbr>URL</code>");
    expect(SOURCE).not.toMatch(/overflow-wrap:\s*anywhere/u);
    page.unmount();
    route.params.slug = "files";
  });

  // Quality pass: the page opened shows its own text's shape until its text comes, never the last page's under its title.
  it("shows the page opened as being read, not the last page's text, until its own text comes", async () => {
    const page = await opened();
    const lastText = page.setup.raw;
    route.params.slug = "faq";
    await nextTick();
    const whileRead = [page.setup.reading, page.setup.raw === lastText, page.setup.outline.length];
    await vi.waitFor(() => expect(page.setup.reading).toBe(false));
    expect([whileRead, page.setup.raw.startsWith("# "), page.setup.raw === lastText]).toEqual([[true, false, 0], true, false]);
    page.unmount();
    route.params.slug = "files";
  });

  it("draws a quote with the rich text's rule at its left", () => {
    const quote = /\.mb-help__article :deep\(blockquote\)\s*\{([^}]*)\}/u.exec(SOURCE)?.[1] || "";
    expect(quote).toMatch(/border-left:\s*2px solid rgb\(var\(--v-theme-outline-variant\)\)/u);
  });
});

// The results open under the search field, never over its foot: their top is the field's height, as Vuetify draws a field
// of its density (VInput.css's --v-input-control-height), and the 4px gap every search's results keep (Connect apps').
describe("the help centre's search results", () => {
  it("open 4px under the search field, as tall as Vuetify draws it", () => {
    const density = /<div class="mb-help__search-box">\s*<v-text-field[^>]*?\sdensity="(\w+)"/u.exec(SOURCE)?.[1];
    const vuetify = readFileSync(new URL("../../node_modules/vuetify/lib/components/VInput/VInput.css", import.meta.url), "utf8");
    const height = Number(new RegExp(`\\.v-input--density-${density}\\s*\\{[^}]*--v-input-control-height:\\s*(\\d+)px`, "u").exec(vuetify)?.[1]);
    const top = Number(/^(\d+)px$/u.exec(rule(stylesOf("components/help/HelpCentre.vue"), ".mb-help__results").top || "")?.[1]);
    expect([density, height, top]).toEqual(["comfortable", 48, height + 4]);
  });
});
