import { afterEach, describe, expect, it, vi } from "vitest";
import { h } from "vue";
import { rendered, textOf } from "./ssrRendered.js";

// The words the shell's own screens say for what a person does (User experience pass, 3 Dec 2026): the search palette
// calls Connect accounts by the name the sidebar and its window give it, signing an app in from a chat is "Connect", a
// proposed room says Public with the globe every Public room has, and removing the home's website says what stops it.
// The parts with screens of their own render nothing; dialogs render in place, as they do once open in a browser.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      inheritAttrs: false,
      setup: (_props, { slots, attrs }) => () => render("div", { class: "v-dialog", role: "dialog", ...attrs }, slots.default?.())
    })
  };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAddAccount.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPluginLogo.vue", () => none);
const site = vi.hoisted(() => ({ hasPages: false, removed: 0 }));
const PUBLISHED = vi.hoisted(() => Object.assign(new Error("Pages are published on this website: menu.html. Open the page, select Share, then Unpublish."), { status: 409, code: "websites_pages_published" }));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({
  websitesApi: {
    get: async () => ({ canManage: true, canUseFolder: true, website: { kind: "folder", folder: "/var/www", baseUrl: "https://example.com/", hasPages: site.hasPages } }),
    remove: async () => {
      site.removed += 1;
      throw PUBLISHED;
    }
  }
}));

const { default: MercbotConnectExplainer } = await import("../../src/components/mercbot/MercbotConnectExplainer.vue");
const { default: MercbotRoomProposal } = await import("../../src/components/mercbot/MercbotRoomProposal.vue");
const { default: MercbotSettingsWebsite } = await import("../../src/components/mercbot/MercbotSettingsWebsite.vue");
const { paletteCommands } = await import("../../src/components/mercbot/paletteEntries.js");

describe("the search palette's commands", () => {
  it("call Connect accounts by the name the sidebar and its own window give it", () => {
    const titles = paletteCommands({ settingsSections: [], theme: "system" }).map((command) => command.title);
    expect(titles.filter((title) => /connect accounts/iu.test(title))).toEqual(["Connect accounts"]);
  });
});

describe("connecting an app from a chat's card", () => {
  it("is named Connect, as Connect accounts and the card say it", async () => {
    const plugin = { id: "gmail", name: "Gmail", oauth: true, accounts: [], logo: "" };
    const { html } = await rendered(MercbotConnectExplainer, { modelValue: true, plugin, botName: "Chef" });
    expect(textOf(/<h2[^>]*>([\s\S]*?)<\/h2>/u.exec(html)?.[1])).toBe("Connect Gmail to Mercbot");
    // It is the shared dialog frame, named by its title (aria-labelledby).
    expect(html).toMatch(/aria-labelledby="([^"]+)"[\s\S]*<h2 id="\1"[^>]*>Connect Gmail to Mercbot</u);
  });
});

describe("a room a bot proposes", () => {
  /** The markup the app's Vuetify draws for a 14px icon. */
  const drawn = async (icon) => {
    const { VIcon } = await import("vuetify/components/VIcon");
    return (await rendered({ render: () => h(VIcon, { icon, size: 14 }) })).html;
  };
  /** The proposed room's kind: its icon and word. */
  const kindOf = (html) => /<span class="mb-room-card__kind[^"]*">([\s\S]*?)<\/span>/u.exec(html)?.[1] || "";

  it("shows Public with the globe every Public room has in the sidebar, and Private with its lock", async () => {
    const room = { title: "Garden", kind: "public", bots: [], people: [], brief: "Plan the beds." };
    const open = kindOf((await rendered(MercbotRoomProposal, { room })).html);
    const locked = kindOf((await rendered(MercbotRoomProposal, { room: { ...room, kind: "private" } })).html);
    expect([open.includes(await drawn("$language")), textOf(open)]).toEqual([true, "Public"]);
    expect([locked.includes(await drawn("$lock")), textOf(locked)]).toEqual([true, "Private"]);
  });
});

describe("removing the home's website", () => {
  afterEach(() => {
    Object.assign(site, { hasPages: false, removed: 0 });
  });

  it("asks first, saying what is forgotten, when no page is published on it", async () => {
    site.hasPages = false;
    const { html } = await rendered(MercbotSettingsWebsite, {}, async (setup) => {
      await setup.read();
      setup.askRemove();
    });
    expect(html).toContain("Mercbot forgets where it publishes pages. You can set it up again at any time.");
  });

  it("asks nothing while pages are published on it, and says the server's sentence naming them", async () => {
    site.hasPages = true;
    site.removed = 0;
    const { html, setup } = await rendered(MercbotSettingsWebsite, {}, async (page) => {
      await page.read();
      await page.askRemove();
    });
    expect([setup.removing, site.removed]).toEqual([false, 1]);
    expect(textOf(html)).toContain("Pages are published on this website: menu.html. Open the page, select Share, then Unpublish.");
  });
});
