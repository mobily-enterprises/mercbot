import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The place picker's Find a room or chat (D-47, data pass 2 Dec 2026): shown only when the browser's places say the
// person has older chats than the newest listed (`more`). How it searches is tests/client/fileBrowser.vitest.js's
// "finding an older room or chat". The dialog is shown in place, as it is once open; the folder route is a stand-in.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: { list: async (botId, folder) => ({ path: folder, entries: [{ path: `${folder}/Invoices`, folder: true }] }) }
}));

const { orderPlaces } = await import("../../src/components/files/filePlaces.js");
const { default: MercbotPlacePicker } = await import("../../src/components/files/MercbotPlacePicker.vue");

const PLACES = orderPlaces([
  { kind: "home", label: "Home files" },
  { kind: "bot", botId: "3", name: "Ledger", color: "blue", shape: "cloud" },
  { kind: "chat", chatId: "20", title: "Garden", private: false, direct: null, archived: false }
]);

/** The open picker's HTML, with `more` as given. */
async function picker(more) {
  const app = createSSRApp({ render: () => h(MercbotPlacePicker, { modelValue: true, mode: "copy", path: "/files/shared/a.txt", from: "home", places: PLACES, more }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1280 } }));
  return (await renderToString(app)).replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
}

describe("the place picker's search", () => {
  it("shows Find a room or chat above the places only when there are more", async () => {
    // The text field's and the select's labels each show twice (Vuetify's floating and resting label).
    expect(await picker(false)).toBe("Copy a.txt to… Place Home files Place Home files Cancel Copy here");
    expect(await picker(true)).toBe("Copy a.txt to… Find a room or chat Find a room or chat Place Home files Place Home files Cancel Copy here");
  });
});
