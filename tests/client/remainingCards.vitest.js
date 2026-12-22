import { createSSRApp, h, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";

// The rest of Mercbot's pop-ups on the shared dialog frame (amazing mode, D-322: "ANY form is a card that comes up in the
// chat"): New home, Keyboard shortcuts, the vault's CSV import and Notifications show as cards in the chat where the
// shell gives it a place for cards, and are their dialogs where it gives none (Classic). Nothing is read from a server:
// what they'd read are stand-ins that never answer.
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
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({ create: () => new Promise(() => {}), load: async () => [], addressTaken: async () => false })
}));

const CARDS = [
  ["MercbotNewHomeDialog", { open: true }, "New home"],
  ["MercbotShortcutsDialog", { modelValue: true }, "Keyboard shortcuts"],
  ["MercbotVaultImport", { modelValue: true }, "Import from a CSV file"],
  ["MercbotNotificationsCard", { modelValue: true }, "Notifications"]
];
const LOADED = {};
for (const [name] of CARDS) LOADED[name] = (await import(`../../src/components/mercbot/${name}.vue`)).default;

/** `name` rendered open, with the chat's place for cards when `place` names one: what shows in place, and in the chat. */
async function rendered(name, props, place = null) {
  const app = createSSRApp({ render: () => h(LOADED[name], props) });
  app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef(place) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.directive("pending", {});
  const context = {};
  const html = (await renderToString(app, context)).replace(/ data-v-[0-9a-f]+/gu, "");
  const card = String(context.teleports?.[place] ?? "").replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&#39;", "'");
  return { html, card };
}
/** A card's title, its head's heading. */
const titleOf = (html) => html.match(/<h2 [^>]*class="mb-ctemp__title"[^>]*>([^<]*)<\/h2>/u)?.[1] ?? null;

describe("the remaining pop-ups in amazing mode", () => {
  it.each(CARDS)("%s is a card in the chat, with its title and close, and no dialog", async (name, props, title) => {
    const { html, card } = await rendered(name, props, "#cards");
    expect([html.includes('role="dialog"'), card.includes('class="mb-dialog-card"'), titleOf(card), card.includes('aria-label="Close"')])
      .toEqual([false, true, title, true]);
  });

  it.each(CARDS)("%s is its dialog where the chat has no place for cards", async (name, props, title) => {
    const { html, card } = await rendered(name, props);
    expect([html.includes('role="dialog"'), titleOf(html), card]).toEqual([true, title, ""]);
  });
});
