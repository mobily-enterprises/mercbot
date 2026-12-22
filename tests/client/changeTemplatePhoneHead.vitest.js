import { createSSRApp, h, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";

// Change template as Classic's dialog on a phone (D-98): with a template chosen, its Change is in the title bar, in
// reach above the long confirm, as it was before the shared frame; on a computer, and as a card in the chat, it's only
// at the foot. The window's width is a stand-in; the dialog is drawn in place; the parts with screens of their own and
// the bot routes are stand-ins.
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => display }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => render("div", { class: "v-dialog", role: "dialog" }, slots.default?.()) }) };
});
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { homeTemplates: () => new Promise(() => {}), homeTemplate: () => new Promise(() => {}), changeTemplate: async () => ({}) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {} }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
const { default: MercbotChangeTemplateDialog } = await import("../../src/components/mercbot/MercbotChangeTemplateDialog.vue");

/** The words of the buttons in the title bar, at `width`, with a template chosen; in the chat's card place if `place`. */
async function headButtons(width, place = null) {
  display.width = ref(width);
  const app = createSSRApp({ render: () => h(MercbotChangeTemplateDialog, { modelValue: true, bot: { id: "7", name: "Chef", template: null } }) });
  app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef(place) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  app.mixin({
    serverPrefetch() {
      if (this.$.type !== MercbotChangeTemplateDialog) return;
      this.$.setupState.chosen = { tag: "chef", library: true };
      this.$.setupState.detail = { tag: "chef", description: "Cooks", instructions: "", skills: [] };
    }
  });
  const context = {};
  const html = (await renderToString(app, context)) + String(context.teleports?.[place] ?? "");
  const head = html.match(/<div class="mb-ctemp__head"[^>]*>([\s\S]*?)<\/div>/u)?.[1] || "";
  return [...head.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inner]) => inner.replace(/<[^>]+>/gu, "").trim()).filter(Boolean);
}

describe("Change template's title bar", () => {
  it("has Change on a phone, as Classic's dialog", async () => {
    expect(await headButtons(360)).toEqual(["Change"]);
  });

  it("has none on a computer, nor as a card in the chat", async () => {
    expect([await headButtons(1280), await headButtons(360, "#cards")]).toEqual([[], []]);
  });
});
