import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { buttonNamed, rendered } from "./ssrRendered.js";

// Plain text on a help page (/help): the page's own Markdown, as it is in help/, in place of the formatted page, with no
// "On this page" outline beside it, and its button, pressed, offers Formatted to go back. The pages are Mercbot's own
// help/ files; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
vi.mock("vue-router", async () => {
  const { RouterLinkAnchor } = await import("./routerLinkAnchor.js");
  return {
    useRoute: () => route,
    useRouter: () => ({ push() {} }),
    RouterLink: RouterLinkAnchor
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

const FILES = readFileSync(new URL("../../help/files.md", import.meta.url), "utf8");
const unescaped = (html) => html.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** The help centre's HTML on Files once its text has come, Plain text pressed when `plain`. */
async function page(plain) {
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title: "", getElementById: () => null });
  const { html } = await rendered(HelpCentre, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.raw).not.toBe(""));
    setup.plain = plain;
  });
  return html;
}

describe("Plain text on a help page", () => {
  it("shows the page's own Markdown, as it is in help/", async () => {
    const html = await page(true);
    expect(unescaped(/<pre class="mb-help__plain">([\s\S]*?)<\/pre>/u.exec(html)?.[1] ?? "")).toBe(FILES);
  });

  it("shows no outline of the page beside it", async () => {
    const html = await page(true);
    expect(html.includes('aria-label="On this page"')).toBe(false);
  });

  it("offers Formatted, pressed, to go back", async () => {
    const html = await page(true);
    expect([buttonNamed(html, "Formatted")?.["aria-pressed"], buttonNamed(html, "Plain text")]).toEqual(["true", null]);
  });
});

describe("a formatted help page", () => {
  it("shows its outline beside it and offers Plain text, not pressed", async () => {
    const html = await page(false);
    expect([html.includes('aria-label="On this page"'), html.includes('class="mb-help__plain"'), buttonNamed(html, "Plain text")?.["aria-pressed"]])
      .toEqual([true, false, "false"]);
  });
});
