import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// Who can open a page is where it's kept (D-112 R6, D13), said at the top of its Share (MercbotPageShare.vue): a page in a
// chat's folder, everyone who can open that chat; one in the bot's folder, everyone in the home, by its name. The dialog
// renders in place, as it does once it's open; the home's website part isn't in.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/websiteParts.js", () => ({ default: { settingsSections: [], pageShare: null } }));
const { default: MercbotPageShare } = await import("../../src/components/mercbot/MercbotPageShare.vue");

/** The Share open on `path`: who it names, and what it says they can do. */
async function who(path) {
  const { html } = await rendered(MercbotPageShare, { modelValue: true, botId: "7", path, title: "Menu", homeName: "Rossi family" });
  return [...wordsIn(html, /class="mb-page-share__name"/u), ...wordsIn(html, /class="mb-page-share__note"/u)];
}

describe("who a page's Share says can open it", () => {
  it("is everyone who can open the chat, for a page in a chat's folder", async () => {
    expect(await who("/files/chat/Pages/menu.html")).toEqual(["Everyone who can open this chat", "Can open it, like every file in this chat"]);
  });

  it("is everyone in the home, by its name, for a page in the bot's folder", async () => {
    expect(await who("/files/bot/Pages/menu.html")).toEqual(["Everyone in Rossi family", "Can open it, like every file in the home"]);
  });
});
