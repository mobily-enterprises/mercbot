import { createSSRApp, h, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";

// Settings in amazing mode (D-322, plan item 33): one card in the chat of drawn tiles, one for each section the person
// may use, and each section tapped its own card under it, the same component Classic's Settings shows, stacked two deep
// (P2): the Settings card stays, dimmed and smaller, another tile replaces the section open, and on a phone the section's
// card has a back chip naming Settings. Sections' own content is stand-ins recording what Settings gives them.
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const stub = vi.hoisted(() => async (name, emits) => {
  const { defineComponent, h: render } = await import("vue");
  return { __esModule: true, default: defineComponent({ name, inheritAttrs: false, emits, setup: () => () => render("div", { "data-stub": name }, name) }) };
});
vi.mock("../../src/components/mercbot/MercbotSettingsGeneral.vue", () => stub("MercbotSettingsGeneral", ["theme", "failure", "notify"]));
vi.mock("../../src/components/mercbot/MercbotSettingsPermissions.vue", () => stub("MercbotSettingsPermissions", ["failure", "notify"]));
vi.mock("../../src/components/mercbot/MercbotSettingsAbout.vue", () => stub("MercbotSettingsAbout", ["notify"]));

const { artFor, settingsStack, settingsTiles, SETTINGS_ART_KINDS } = await import("../../src/components/mercbot/settingsCards.js");
const { listedSections } = await import("../../src/components/mercbot/settingsSections.js");
const { default: MercbotMenuArt } = await import("../../src/components/mercbot/MercbotMenuArt.vue");
const { default: MercbotSettingsCards } = await import("../../src/components/mercbot/MercbotSettingsCards.vue");

const PHONE = 390;
const COMPUTER = 1280;
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

/** The cards Settings puts in the chat's place for cards, at `width`: each card's title, its words, and whether it's beneath. */
async function cardsAt(width, props) {
  const app = createSSRApp({ render: () => h(MercbotSettingsCards, { modelValue: true, ...props }) });
  app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards") });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  const context = {};
  const html = await renderToString(app, context);
  const place = String(context.teleports?.["#cards"] ?? "").replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&#39;", "'");
  return {
    dialog: html.includes('role="dialog"'),
    cards: [...place.matchAll(/<div ([^>]*class="[^"]*mb-settings-cards[^"]*"[^>]*)>[\s\S]*?<h2[^>]*>([^<]*)<\/h2>/gu)]
      .map(([, opening, title]) => `${title}${opening.includes("mb-settings-cards--beneath") ? ", beneath" : ""}`),
    tiles: [...place.matchAll(/<button[^>]*mb-settings-cards__tile[^>]*>[\s\S]*?mb-settings-cards__name">([^<]*)</gu)].map((match) => match[1]),
    back: [...place.matchAll(/<button[^>]*mb-settings-cards__back[^>]*>([\s\S]*?)<\/button>/gu)].map((match) => words(match[1])),
    shown: [...place.matchAll(/data-stub="([^"]*)"/gu)].map((match) => match[1])
  };
}

describe("the Settings card's tiles", () => {
  it("are the sections the person may use, each drawn, a member's without the owners' and admins' sections", () => {
    const member = settingsTiles(listedSections([], new Set(), false), "");
    const owner = settingsTiles(listedSections([], new Set(), true), "vault");
    expect(member.map((tile) => tile.title)).toEqual([
      "General", "Computer", "Permissions", "Templates", "Bots' common knowledge", "Recurring tasks", "Vault", "Spending", "Mercbot account", "About"
    ]);
    expect([owner.length, owner.filter((tile) => tile.open).map((tile) => tile.title), owner.every((tile) => tile.art.startsWith("set-"))]).toEqual([13, ["Vault"], true]);
  });

  it("draws a section a copy adds as Settings' cog, unless it names a drawing", () => {
    expect([artFor({ value: "reports" }), artFor({ value: "reports", art: "connect" }), artFor({ value: "vault" })]).toEqual(["settings", "connect", "set-vault"]);
  });

  it("draws a section a copy adds with its own drawing component, keeping Settings' cog as its kind", () => {
    const Drawing = { name: "CopyDrawing" };
    const [tile] = settingsTiles([{ value: "reports", title: "Reports", art: Drawing }], "");
    expect([tile.drawing, tile.art]).toEqual([Drawing, "settings"]);
    expect(settingsTiles([{ value: "x", title: "X", art: "set-vault" }], "")[0].drawing).toBe(null);
  });

  it("each has a drawing of its own", async () => {
    const drawn = [];
    for (const kind of SETTINGS_ART_KINDS) {
      const app = createSSRApp({ render: () => h(MercbotMenuArt, { kind }) });
      const html = await renderToString(app);
      drawn.push((html.match(/<(rect|circle|path|ellipse)\b/gu) || []).length > 1);
    }
    expect([SETTINGS_ART_KINDS.length, drawn.every(Boolean)]).toEqual([13, true]);
  });
});

describe("the Settings card stack", () => {
  const sections = listedSections([], new Set(), true);

  it("is nothing while Settings is closed, and the Settings card alone with no section open", () => {
    expect(settingsStack({ open: false, section: "vault", sections, phone: true }).cards).toEqual([]);
    expect(settingsStack({ open: true, section: "", sections, phone: true })).toEqual({ cards: [{ value: "", title: "Settings" }], top: { value: "", title: "Settings" }, beneath: false, back: "" });
  });

  it("puts a section's card on the Settings card, two deep, the back chip naming Settings on a phone only", () => {
    const onPhone = settingsStack({ open: true, section: "vault", sections, phone: true });
    const onComputer = settingsStack({ open: true, section: "vault", sections, phone: false });
    expect([onPhone.cards.map((card) => card.title), onPhone.beneath, onPhone.back, onComputer.back]).toEqual([["Settings", "Vault"], true, "Settings", ""]);
  });

  it("never opens a section the person can't use", () => {
    const member = listedSections([], new Set(), false);
    expect(settingsStack({ open: true, section: "main-bot", sections: member, phone: false }).cards.map((card) => card.title)).toEqual(["Settings"]);
  });
});

describe("Settings as cards in the chat", () => {
  it("opens on the Settings card of tiles, as a card rather than a dialog", async () => {
    const { dialog, cards, tiles, shown } = await cardsAt(COMPUTER, { manages: false });
    expect([dialog, cards, tiles.length, tiles[0], shown]).toEqual([false, ["Settings"], 10, "General", []]);
  });

  it("shows the section open as its own card under the Settings card, which stays beneath it", async () => {
    const { cards, shown, back } = await cardsAt(COMPUTER, { section: "permissions" });
    expect([cards, shown, back]).toEqual([["Settings, beneath", "Permissions"], ["MercbotSettingsPermissions"], []]);
  });

  it("gives the section's card a back chip naming Settings on a phone", async () => {
    const { cards, back } = await cardsAt(PHONE, { section: "about" });
    expect([cards, back]).toEqual([["Settings, beneath", "About"], ["Settings"]]);
  });
});

describe("moving through the Settings cards", () => {
  /**
   * Settings drawn at `section` on a phone, with what it sets and says: `frames`, each card's listeners (its close), and
   * `press(className, nth)`, the click of the nth button in the cards with that class, called as the browser would.
   */
  async function drawnAt(section, extra = {}) {
    const said = [];
    const props = {
      modelValue: true,
      section,
      manages: true,
      "onUpdate:modelValue": (value) => said.push(["open", value]),
      "onUpdate:section": (value) => said.push(["section", value]),
      onFailure: (error) => said.push(["failure", error]),
      onNotify: (...told) => said.push(["notify", ...told]),
      onTheme: (value) => said.push(["theme", value]),
      ...extra
    };
    const buttons = [];
    const collect = (nodes) => {
      for (const node of [nodes].flat()) {
        if (!node || typeof node !== "object") continue;
        if (node.type === "button") buttons.push(node.props);
        if (Array.isArray(node.children)) collect(node.children);
      }
    };
    const drawn = [];
    const app = createSSRApp({ render: () => h(MercbotSettingsCards, props) });
    app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards") });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: PHONE, clientHeight: 800 } }));
    app.config.warnHandler = () => {};
    app.mixin({
      created() {
        drawn.push({ name: this.$options.name ?? this.$options.__name, given: this.$.vnode.props || {}, slot: this.$slots.default });
      }
    });
    await renderToString(app, {});
    const frames = drawn.filter((part) => part.name === "MercbotDialogFrame");
    for (const frame of frames) collect(frame.slot?.() ?? []);
    const press = (className, nth = 0) => buttons.filter((button) => JSON.stringify(button.class).includes(className))[nth].onClick();
    return { drawn, said, frames, press };
  }

  it("opens the section a tile names", async () => {
    const { press, said } = await drawnAt("");
    press("mb-settings-cards__tile", 5);
    expect(said).toEqual([["section", "templates"]]);
  });

  it("goes back to the tiles by the back chip or the section's close, and closes Settings by its own", async () => {
    const { press, frames, said } = await drawnAt("about");
    press("mb-settings-cards__back");
    frames[1].given.onClose();
    frames[0].given.onClose();
    expect(said).toEqual([["section", ""], ["section", ""], ["open", false]]);
  });

  it("passes on a section's failure and notify as Classic's Settings does, with all a notify says", async () => {
    const { drawn, said } = await drawnAt("permissions");
    const permissions = drawn.find((part) => part.name === "MercbotSettingsPermissions");
    permissions.given.onFailure("broke");
    permissions.given.onNotify("Rule removed.", { label: "Undo" });
    expect(said).toEqual([["failure", "broke"], ["notify", "Rule removed.", { label: "Undo" }]]);
  });

  it("gives General the theme and the person's name, and passes on a theme it chooses", async () => {
    const { drawn, said } = await drawnAt("general", { theme: "dark", displayName: "Anna", initials: "A" });
    const general = drawn.find((part) => part.name === "MercbotSettingsGeneral");
    general.given.onTheme("light");
    expect([general.given.theme, general.given.displayName, said]).toEqual(["dark", "Anna", [["theme", "light"]]]);
  });
});
