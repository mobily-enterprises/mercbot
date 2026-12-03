import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An old Markdown page (D-74) is a bot's writing, which a stranger's page or email can steer: it shows as a document,
// its checklist items as boxes, and nothing in its text runs as markup in Mercbot's own page.
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({ previewUrl: () => "/preview", checkPageItem: async () => ({}) }));
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");

afterEach(() => vi.unstubAllGlobals());

/** The page's HTML once its text, as the server answers it, has loaded. */
async function shown(text) {
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ text }) }));
  const page = bareMount(MercbotMarkdownPage, { botId: "1", path: "/files/bot/Pages/list.md" });
  await vi.waitFor(() => expect(page.setup.html).not.toBe(""));
  const { html } = page.setup;
  page.unmount();
  return html;
}

describe("an old Markdown page's text", () => {
  it("shows markup in it as text, its checklist item as a box", async () => {
    expect(await shown('<img src=x onerror="alert(1)">\n- [x] Milk')).toBe(
      "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>\n<ul>\n" +
        '<li><input type="checkbox" class="mb-md-page__box" data-line="1" checked aria-label="Done: Milk"> Milk</li>\n</ul>\n'
    );
  });

  // Each box is named by its item, so a screen reader moving through the list hears which one it's on, never "Done"
  // over and over; the name is the item's plain words, and markup in them stays text. An item with no words is "Done".
  it("names each checklist box by its item's words", async () => {
    const html = await shown('- [ ] Buy **fresh** milk\n- [x] Call [the plumber](https://example.com)\n- [ ] Fix "the" <b>door</b> & hinge\n- [ ] ');
    expect([...html.matchAll(/aria-label="([^"]*)"/gu)].map(([, name]) => name)).toEqual([
      "Done: Buy fresh milk",
      "Done: Call the plumber",
      "Done: Fix &quot;the&quot; &lt;b&gt;door&lt;/b&gt; &amp; hinge",
      "Done"
    ]);
  });
});
