import { h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// What a copy built on Mercbot adds to a web page's Share (pageShareParts) is for a page the server shares
// (pageDocument.js isPagePath): one in a Pages folder of a bot's folder or the home's, never a chat's page. The added
// part is a stand-in that draws a marker and says it shows; the dialog renders in place, as it does once it's open.
// The home's website's own part (websiteParts.js) isn't in: only what the copy adds is drawn.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/websiteParts.js", () => ({ default: { settingsSections: [], pageShare: null } }));
const { default: MercbotPageShare } = await import("../../src/components/mercbot/MercbotPageShare.vue");
const { default: extensions } = await import("../../src/components/mercbot/extensions.js");
const { isHomePage } = await import("../../src/components/mercbot/filesApi.js");

afterEach(() => {
  extensions.pageShareParts.length = 0;
});

/** Whether the Share open on `path` draws the added part, once the part has said it shows. */
async function drawsAdded(path) {
  extensions.pageShareParts.splice(0, extensions.pageShareParts.length, { component: { render: () => h("span", { "data-added": "share" }) }, visible: async () => true });
  const { html } = await rendered(MercbotPageShare, { modelValue: true, botId: "7", path, title: "Menu", homeName: "Rossi family" }, nextTurn);
  return /<span data-added="share"[^>]*><\/span>/u.test(html);
}

describe("a page's Share", () => {
  it("draws what a copy adds for a page of a bot's folder or the home's, never for a chat's", async () => {
    expect(await drawsAdded("/files/bot/Pages/menu.html")).toBe(true);
    expect(await drawsAdded("/files/shared/Kitchen/Pages/menu.html")).toBe(true);
    expect(await drawsAdded("/files/chat/Pages/menu.html")).toBe(false);
    expect(await drawsAdded("/files/bot/menu.html"), "an .html file outside a Pages folder").toBe(false);
  });

  it("knows a home's page as the server does", () => {
    expect(["/files/bot/Pages/menu.html", "/files/shared/Pages/menu.html", "/files/chat/Pages/menu.html", "/files/bot/Pages/menu.md", "/files/bot/Pages/a/menu.html"].map(isHomePage))
      .toEqual([true, true, false, false, false]);
  });
});
