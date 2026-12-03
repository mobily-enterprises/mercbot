import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The search palette for a screen reader: its field is a combobox that controls the list of results, and says which
// result the arrows are on (aria-activedescendant), as focus stays in the field while they move. Before typing, the
// first row is the one Enter would open.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { search: async () => ({}) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { archived: async () => ({ chats: [] }) } }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [] }) } }));
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

const KITCHEN = { id: "4", title: "Kitchen", place: "rooms", people: [], bots: [], lastMessageAt: "2026-12-01T10:00:00.000Z" };

async function rendered() {
  const app = createSSRApp({ render: () => h(MercbotSearchPalette, { chats: [KITCHEN], modelValue: true }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
const attribute = (tag, name) => new RegExp(` ${name}="([^"]*)"`, "u").exec(tag)?.[1];

describe("the search palette for a screen reader", () => {
  it("is a combobox controlling its list of results, at the first result", async () => {
    const html = await rendered();
    const field = html.match(/<input[^>]*class="mb-palette__input"[^>]*>/u)[0];
    const list = html.match(/<ul[^>]*role="listbox"[^>]*>/u)[0];
    const firstOption = html.match(/<li[^>]*role="option"[^>]*>/u)[0];
    expect([attribute(field, "role"), attribute(field, "aria-expanded"), attribute(field, "aria-autocomplete")]).toEqual(["combobox", "true", "list"]);
    expect(attribute(field, "aria-controls")).toBe(attribute(list, "id"));
    expect(attribute(field, "aria-activedescendant")).toBe(attribute(firstOption, "id"));
    expect(attribute(firstOption, "aria-selected")).toBe("true");
  });
});
