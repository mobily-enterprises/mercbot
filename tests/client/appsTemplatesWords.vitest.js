import { beforeEach, describe, expect, it, vi } from "vitest";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// Get BotApps (D-35, D-141) names one thing one way: what the home has already is "In this home", a template's and a
// shared table's alike; and a search that finds nothing offers to clear the filters in those words, as every other
// list does. The routes are stand-ins, read before the tab renders, as a browser shows them a moment after it opens.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsTemplates" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const route = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const opened = vi.hoisted(() => []);
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, address) => opened.push([app.slug, address]) }));
const pinning = vi.hoisted(() => ({ pins: [], set: [], changed: 0, fail: null }));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({ appsChanged: () => (pinning.changed += 1) }));
const notices = vi.hoisted(() => []);
vi.mock("../../src/components/apps/appEmbed.js", () => ({ leaveNotice: (slug, notice) => notices.push([slug, notice]) }));
/** A library bot as a template's card shows it: its slug, name, colour and shape (D-296). */
const face = (slug, name, color = "#8F59F9", shape = "sunny") => ({ slug, name, color, shape });
// Each bot's own face, as MercbotAvatar draws it from the bot's colour and shape.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", async () => {
  const { h } = await import("vue");
  return { default: { props: ["bot", "size", "still"], setup: (props) => () => h("span", { "data-face": `${props.bot.name} ${props.bot.color} ${props.bot.shape}` }) } };
});
const template = (key, name, extra) => ({ key, name, description: `${name} for the home`, icon: "apps", color: "#1E5BD8", audiences: ["family"], abilities: [], tables: ["contacts"], tableNames: ["Contacts"], screens: 2, ...extra });
const listed = vi.hoisted(() => ({ canManage: true }));
const asked = vi.hoisted(() => ({ calls: [] }));
// The install's answer: published at once (D-293) unless a test says otherwise.
const installs = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askInChat: async (router, where) => asked.calls.push(where) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    templates: async () => ({
      templates: [template("crm", "CRM", { inHome: "crm" }), template("stock", "Stock", { tables: ["stock_items"], tableNames: ["Stock items"], bot: "inventory", bots: ["inventory"], botFaces: [face("inventory", "Restock", "#2E7D32", "sunny")] }),
        template("desk", "Desk", { bot: "posts", bots: ["posts", "herald"], botFaces: [face("posts", "Chorus", "#C2185B", "blob"), face("herald", "Herald", "#1565C0", "cloud")] }),
        template("trio", "Trio", { bot: "a", bots: ["a", "b", "c"], botFaces: [face("a", "Ada"), face("b", "Bea"), face("c", "Cy")] })],
      sharedTables: [{ key: "contacts", label: "Contacts", description: "People.", inHome: true, linksTo: [] }],
      canManage: listed.canManage
    }),
    builder: async () => ({ builder: { id: "3", name: "Mercbot" } }),
    installTemplate: async () => installs.answer,
    list: async () => {
      if (pinning.fail) throw pinning.fail;
      return { apps: [], pins: pinning.pins };
    },
    setPins: async (appIds) => {
      pinning.set.push(appIds);
      return { pins: appIds };
    }
  }
}));
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
async function render(query = {}, steps = undefined) {
  Object.assign(route, { query });
  return words((await rendered(AppsTemplates, {}, steps)).html);
}

describe("Get BotApps' words", () => {
  it("says what the home has already as \"In this home\", for a template and a shared table alike", async () => {
    const text = await render();
    expect([text.match(/In (this|your) home/gu)]).toEqual([["In this home", "In this home"]]);
  });

  it("offers Clear filters when a search finds no ready-made app", async () => {
    const text = await render({ q: "submarine" });
    expect(text).toContain("No ready-made apps match. Clear filters");
  });
});

// A card names its tables as the home will see them, never their keys; and someone who can't install is given a way to
// ask the Builder, rather than only told to (UX pass).
describe("Get BotApps' cards", () => {
  it("say the bots a template comes with, by name, joined, and nothing for one without (D-296, D-297)", async () => {
    const text = await render();
    expect(text.match(/Comes with .+? (?=\d screens)/gu)).toEqual(["Comes with Restock ", "Comes with Chorus and Herald ", "Comes with Ada, Bea and Cy "]);
  });

  it("show each bot it comes with by its own face, in its colour and shape", async () => {
    Object.assign(route, { query: {} });
    const { html } = await rendered(AppsTemplates, {});
    expect([...html.matchAll(/data-face="([^"]+)"/gu)].map((match) => match[1])).toEqual([
      "Restock #2E7D32 sunny", "Chorus #C2185B blob", "Herald #1565C0 cloud", "Ada #8F59F9 sunny", "Bea #8F59F9 sunny", "Cy #8F59F9 sunny"
    ]);
  });

  it("name a template's tables as the home sees them", async () => {
    const text = await render();
    expect(text).toContain("2 screens · tables: Stock items");
    expect(text).not.toContain("stock_items");
  });

  it("offer someone who can't install an Ask the Builder that opens its chat with the request begun", async () => {
    listed.canManage = false;
    asked.calls = [];
    try {
      let setupState = null;
      const text = await render({}, async (setup) => {
        setupState = setup;
      });
      expect(text).toContain("Ask the Builder to install it");
      await setupState.askToInstall({ name: "Stock" });
      expect(asked.calls).toEqual([{ chat: "/", botId: "3", line: "Please install the ready-made app Stock for this home. ", keep: true }]);
    } finally {
      listed.canManage = true;
    }
  });
});

const installed = (extra = {}) => ({
  app: { id: "40", slug: "stock", name: "Stock" }, errors: [], skipped: 0, aiOn: false, bot: { id: "8", name: "Restock" }, bots: [{ id: "8", name: "Restock" }], published: true, ...extra
});
beforeEach(() => {
  installs.answer = installed();
  notices.length = 0;
  opened.length = 0;
  Object.assign(pinning, { pins: [], set: [], changed: 0, fail: null });
});
/** Installs Stock, then answers the pin offer (`pin`): what was open and offered between the two; `onNotify` hears the tab's notes. */
async function installStock(pin, onNotify = () => {}) {
  let between = null;
  await rendered(AppsTemplates, { onNotify }, async (setup) => {
    await setup.install({ key: "stock", name: "Stock", needs: null }, false);
    between = { opened: opened.length, offered: setup.offered?.app.name ?? null };
    await setup.answerPin(pin);
  });
  return between;
}

// Installing a template that comes with its bot says so (UX pass), rather than adding the bot without a word; it's
// published at once and opens live, ready to use (D-293), or stays a draft, saying why, when publishing it was refused.
describe("installing a template with its bot", () => {
  it("says the app is installed and ready with its bot, by name, and opens it live", async () => {
    await installStock(false);
    expect(notices).toEqual([["stock", { text: "Stock is installed and ready, with its bot, Restock." }]]);
    expect(opened).toEqual([["stock", "/apps/stock"]]);
  });

  it("names every bot an app came with, as its bots, when it came with several (D-297)", async () => {
    installs.answer = installed({ bots: [{ id: "8", name: "Chorus" }, { id: "9", name: "Herald" }], bot: { id: "8", name: "Chorus" } });
    await installStock(false);
    expect(notices).toEqual([["stock", { text: "Stock is installed and ready, with its bots, Chorus and Herald." }]]);
  });

  it("says an app whose publishing was refused is a draft, with the refusal, and opens its draft", async () => {
    const refusal = "Not published: the test Adds stock failed. Ask the Builder to fix the app or the test, then publish again.";
    installs.answer = installed({ published: false, publishError: refusal });
    await installStock(false);
    expect(notices).toEqual([["stock", { text: `Stock is ready as a draft, with its bot, Restock. ${refusal}` }]]);
    expect(opened).toEqual([["stock", "/apps/stock?version=draft"]]);
  });
});

// Once installed, the app is offered to be pinned to the home's sidebar before it opens (D-293).
describe("the pin offer after an install", () => {
  it("is made before the app opens", async () => {
    expect(await installStock(false)).toEqual({ opened: 0, offered: "Stock" });
  });

  it("Pin adds the app after the home's pins as read, tells the sidebar, then opens the app", async () => {
    pinning.pins = ["1", "2"];
    await installStock(true);
    expect([pinning.set, pinning.changed, opened]).toEqual([[["1", "2", "40"]], 1, [["stock", "/apps/stock"]]]);
  });

  it("Not now opens the app without reading or changing the pins", async () => {
    pinning.fail = new Error("The pins were read.");
    const said = [];
    await installStock(false, (...note) => said.push(note));
    expect([said, pinning.set, pinning.changed, opened]).toEqual([[], [], 0, [["stock", "/apps/stock"]]]);
  });

  it("Pin with the sidebar's 8 taken changes no pins and says to unpin one first", async () => {
    pinning.pins = ["1", "2", "3", "4", "5", "6", "7", "9"];
    await installStock(true);
    expect([pinning.set, pinning.changed]).toEqual([[], 0]);
    expect(notices).toEqual([["stock", { text: "Stock is installed and ready, with its bot, Restock. It isn't pinned: the sidebar holds 8 pinned apps, so unpin one first." }]]);
  });

  it("Pin that fails says so in the tab and still opens the app", async () => {
    // The pins' read failed with no words of the server's (a proxy's 502): the tab says it in its own.
    pinning.fail = Object.assign(new Error("Request failed with status 502."), { status: 502 });
    const said = [];
    await installStock(true, (...note) => said.push(note));
    expect([said, opened]).toEqual([[["Stock couldn't be pinned. Something went wrong on Mercbot's side. Try again.", "error"]], [["stock", "/apps/stock"]]]);
  });
});

// The kind of use is chosen with filter chips (D-141): to a screen reader a group named Kind of use of toggle buttons, the
// one chosen pressed, as BotApp Center's Show chips are (a name on the chip group alone, with no role, is never read).
describe("Get BotApps' Kind of use chips", () => {
  /** [the role of what's named Kind of use, each chip: [its words, its role, pressed]] with the address's `query`. */
  async function chips(query) {
    Object.assign(route, { query });
    const { html } = await rendered(AppsTemplates);
    const words = wordsIn(html, /aria-pressed="/u);
    return [elements(html, /aria-label="Kind of use"/u).map((group) => group.role), elements(html, /aria-pressed="/u).map((chip, index) => [words[index], chip.role, chip["aria-pressed"]])];
  }

  it("are a group named Kind of use of toggle buttons, All pressed at first", async () => {
    expect(await chips({})).toEqual([["group"], [
      ["All (4)", "button", "true"], ["Corporate (0)", "button", "false"], ["Small business (0)", "button", "false"], ["Family (4)", "button", "false"], ["Personal (0)", "button", "false"]
    ]]);
  });

  it("press the kind the address names, and only it", async () => {
    expect((await chips({ audience: "family" }))[1].map(([words, , pressed]) => [words, pressed]))
      .toEqual([["All (4)", "false"], ["Corporate (0)", "false"], ["Small business (0)", "false"], ["Family (4)", "true"], ["Personal (0)", "false"]]);
  });
});
