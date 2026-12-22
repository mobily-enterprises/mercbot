import { createSSRApp, h, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY, createCardPlaces } from "../../src/components/mercbot/chatCardHost.js";
import { createLayerStack, NO_LAYER_HISTORY } from "../../src/components/mercbot/layerStack.js";

// Amazing mode's cards always come up on top of whatever is open (D-322): an open page and the computer's full live view
// cover the chat, so each draws a tray of its own and puts it on the shell's places while it's open (its `:ref`), and a
// form opened then is a card in that tray, not in the chat hidden under it. Classic has no trays: every frame is a
// dialog. The tests render on the server, which sets no refs: a surface's tray is put on the places as the page would,
// by the ref function the surface gives its tray, with a selector for the element. The page's and the live view's own
// parts (the page itself, the computer's screen and its routes) are stand-ins; the frame is the shared one every form
// uses.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      inheritAttrs: false,
      props: { modelValue: Boolean },
      setup: (props, { slots }) => () => (props.modelValue ? render("div", { class: "v-dialog", role: "dialog" }, slots.default?.()) : null)
    })
  };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageVersions.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotMarkdownPage.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotMenu.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPasteButton.vue", () => none);
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return { computerKey: (chatId) => String(chatId ?? ""), computerApi: { wake: () => new Promise(() => {}) }, useComputerStream: () => ({ state: ref("awake"), error: ref(""), learned() {}, reconnect() {} }), afterStateChange: () => "" };
});
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null, pageMatchesMedia: () => false }));
const { default: MercbotDialogFrame } = await import("../../src/components/mercbot/MercbotDialogFrame.vue");
const { default: MercbotPageView } = await import("../../src/components/mercbot/MercbotPageView.vue");
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

const strip = (html) => html.replace(/ data-v-[0-9a-f]+(="")?/gu, "").replaceAll("&#39;", "'");
const words = (html) => strip(html).replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

/** `component` rendered with `props` and the shell's `places`, after `drive` had its setup: its HTML. */
async function render(component, props, places, drive = () => {}) {
  const app = createSSRApp({ render: () => h(component, props, { default: () => "Who can open it" }) });
  app.provide(CHAT_CARD_HOST_KEY, places);
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    serverPrefetch() {
      if (this.$.type === component) drive(this.$.setupState);
    }
  });
  const context = {};
  const html = strip(await renderToString(app, context));
  return { html, teleports: Object.fromEntries(Object.entries(context.teleports || {}).map(([to, shown]) => [to, words(shown)])) };
}

/** A form ("Share") opened on the shared frame with the shell's `places`: where it shows, and whether as a dialog. */
async function formShows(places) {
  const { html, teleports } = await render(MercbotDialogFrame, { open: true, title: "Share" }, places);
  return { dialog: html.includes('role="dialog"'), teleports };
}

/**
 * The shell's places (amazing mode or Classic), with the chat's place `#chat`, and `surface` rendered over it with
 * `props`, its tray put on the places as `#tray`: what it drew, its tray's ref, and the places.
 */
async function opened(surface, props, { amazing = true } = {}) {
  const places = createCardPlaces(shallowRef("#chat"), () => amazing);
  let placeTray = null;
  const { html } = await render(surface, props, places, (setup) => {
    placeTray = setup.placeTray;
  });
  const drawn = /mb-(page-view|live)__cards/u.test(html);
  if (drawn) placeTray("#tray");
  return { drawn, placeTray, places };
}

describe("the places for amazing mode's cards", () => {
  it("are the chat's own, then the tray put on last that's still open", () => {
    const places = createCardPlaces(shallowRef("#chat"), () => true);
    const seen = [places.element.value];
    const offPage = places.push("#page");
    seen.push(places.element.value);
    const offLive = places.push("#live");
    seen.push(places.element.value);
    offPage();
    seen.push(places.element.value);
    offLive();
    seen.push(places.element.value);
    expect(seen).toEqual(["#chat", "#page", "#live", "#live", "#chat"]);
  });

  it("count the cards showing in them: a frame shown as a card holds one until it closes, a dialog none", async () => {
    const places = createCardPlaces(shallowRef("#chat"), () => true);
    await formShows(places);
    const classic = createCardPlaces(shallowRef("#chat"), () => false);
    await formShows(classic);
    expect([places.cardsShown.value, classic.cardsShown.value]).toEqual([1, 0]);
  });

  it("are none in Classic, trays or not: every frame is a dialog", () => {
    const places = createCardPlaces(shallowRef("#chat"), () => false);
    places.push("#page");
    expect([places.on.value, places.element.value]).toEqual([false, null]);
  });
});

describe("a form opened while a page is open", () => {
  const page = { botId: "7", path: "/files/chat/plan.html", title: "Plan" };

  it("is a card in the page's tray", async () => {
    const { drawn, places } = await opened(MercbotPageView, page);
    expect([drawn, await formShows(places)]).toEqual([true, { dialog: false, teleports: { "#tray": "Share Who can open it" } }]);
  });

  it("is a card in the chat again once the page has closed", async () => {
    const { placeTray, places } = await opened(MercbotPageView, page);
    placeTray(null);
    expect(await formShows(places)).toEqual({ dialog: false, teleports: { "#chat": "Share Who can open it" } });
  });

  it("is a dialog in Classic, where the page draws no tray", async () => {
    const { drawn, places } = await opened(MercbotPageView, page, { amazing: false });
    expect([drawn, await formShows(places)]).toEqual([false, { dialog: true, teleports: {} }]);
  });
});

describe("a form opened while the computer's live view is open", () => {
  it("is a card in the live view's sheet, over the screen", async () => {
    const { drawn, places } = await opened(MercbotLiveView, { chatId: "9", inControl: true });
    expect([drawn, await formShows(places)]).toEqual([true, { dialog: false, teleports: { "#tray": "Share Who can open it" } }]);
  });

  it("is a card in the chat while the view is minimised, as the chat shows then", async () => {
    const { drawn, places } = await opened(MercbotLiveView, { chatId: "9", inControl: true, minimised: true });
    expect([drawn, await formShows(places)]).toEqual([false, { dialog: false, teleports: { "#chat": "Share Who can open it" } }]);
  });

  it("is over the page under it, the live view's tray put on after the page's", async () => {
    const places = createCardPlaces(shallowRef("#chat"), () => true);
    places.push("#page");
    let placeTray = null;
    await render(MercbotLiveView, { chatId: "9" }, places, (setup) => { placeTray = setup.placeTray; });
    placeTray("#live");
    placeTray("#live");
    expect(await formShows(places)).toEqual({ dialog: false, teleports: { "#live": "Share Who can open it" } });
  });
});

// One way out (amazing mode, layerStack.js): a surface's tray is a card-tray layer while it's drawn, under the cards in
// it; closing it from the top (Escape, a swipe down) closes the surface. The live view's own Escape yields to a card in
// its tray, so the card closes first.
describe("a surface's tray as a layer", () => {
  /** The shell's places with its layers, and `surface` rendered over the chat with `props`: the layers and its setup. */
  async function layered(surface, props) {
    const layers = createLayerStack({ history: NO_LAYER_HISTORY, defer: (work) => work() });
    const places = { ...createCardPlaces(shallowRef("#chat"), () => true), layers };
    let setup = null;
    await render(surface, props, places, (state) => { setup = state; });
    return { layers, setup };
  }

  it("is a tray layer while the page is open, and closing it from the top closes the page", async () => {
    const closes = [];
    const { layers } = await layered(MercbotPageView, { botId: "7", path: "/files/chat/plan.html", title: "Plan", onClose: () => closes.push("close") });
    const kinds = layers.kinds();
    layers.closeTop();
    expect([kinds, closes]).toEqual([["tray"], ["close"]]);
  });

  it("is a tray layer while the live view is full size, none while it's minimised", async () => {
    const full = await layered(MercbotLiveView, { chatId: "9", inControl: true });
    const mini = await layered(MercbotLiveView, { chatId: "9", inControl: true, minimised: true });
    expect([full.layers.kinds(), mini.layers.kinds()]).toEqual([["tray"], []]);
  });

  it("lets Escape go to a card open in the live view's tray, the view staying as it is", async () => {
    const said = [];
    const { setup } = await layered(MercbotLiveView, { chatId: "9", onClose: () => said.push("close") });
    setup.placeTray({ querySelector: (selector) => (selector === ".mb-dialog-card" ? {} : null) });
    const event = { key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    setup.onKey(event);
    expect([said, event.defaultPrevented]).toEqual([[], false]);
  });

  it("still closes the live view on Escape with no card in its tray", async () => {
    const said = [];
    const { setup } = await layered(MercbotLiveView, { chatId: "9", onClose: () => said.push("close") });
    setup.onKey({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    expect(said).toEqual(["close"]);
  });
});
