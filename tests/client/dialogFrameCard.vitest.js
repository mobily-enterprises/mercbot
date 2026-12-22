import { createSSRApp, h, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";

// Amazing mode's cards (D-322): where the shell gives the chat a place for cards, the shared dialog frame shows there as a
// card in the conversation (under Mercbot's line, when it has one) instead of a dialog; with no place, it's the dialog.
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
const { default: MercbotDialogFrame } = await import("../../src/components/mercbot/MercbotDialogFrame.vue");

/** The frame rendered, with the chat's place for cards when `place` names one: what shows in place, and in the chat. */
async function rendered(props, place = null) {
  const app = createSSRApp({ render: () => h(MercbotDialogFrame, props, { default: () => "Body", actions: () => "Done" }) });
  app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef(place) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const context = {};
  const html = (await renderToString(app, context)).replace(/ data-v-[0-9a-f]+/gu, "");
  const card = String(context.teleports?.[place] ?? "").replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&#39;", "'");
  return { html, card };
}
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

describe("the shared dialog frame in amazing mode", () => {
  it("is a card in the chat, under Mercbot's line, with its title, body, actions and close, and no dialog", async () => {
    const { html, card } = await rendered({ open: true, title: "Invite", intro: "Who should join?" }, "#cards");
    expect([html.includes('role="dialog"'), words(card)]).toEqual([false, "Who should join? Invite Body Done"]);
    expect(card).toContain('aria-label="Close"');
  });

  it("leaves out the close of a card that stays until it's done", async () => {
    const { card } = await rendered({ open: true, title: "Add credit", closable: false }, "#cards");
    expect([words(card), card.includes('aria-label="Close"')]).toEqual(["Add credit Body Done", false]);
  });

  // A frame whose work is under way (New home making the home, an import importing) stays until it's done: its close is
  // there but unavailable, as a card and as a dialog, and Escape or Back leave it open.
  it("keeps its close unavailable while it's held open, and the close of one that isn't", async () => {
    const closes = async (props, place = "#cards") => {
      const { html, card } = await rendered({ open: true, title: "New home", ...props }, place);
      return [...(place ? card : html).matchAll(/<button[^>]*aria-label="Close"[^>]*>/gu)].map(([button]) => / disabled/u.test(button));
    };
    expect([await closes({ persistent: true }), await closes({}), await closes({ persistent: true }, null)]).toEqual([[true], [false], [true]]);
  });

  it("shows nothing in the chat while it's closed", async () => {
    const { card } = await rendered({ open: false, title: "Invite" }, "#cards");
    expect(words(card)).toBe("");
  });

  it("is the dialog where the chat has no place for cards", async () => {
    const { html, card } = await rendered({ open: true, title: "Invite", intro: "Who should join?" });
    expect([html.includes('role="dialog"'), html.includes("Who should join?"), card]).toEqual([true, false, ""]);
  });
});

// A card in the chat is a dialog that leaves the chat usable (the browser walk, 22 Dec: no role, no name, the keyboard
// left on what opened it): named by its title, which takes the keyboard as it opens.
describe("a card in the chat, to a screen reader and the keyboard", () => {
  it("is a non-modal dialog named by its title, which can take the keyboard", async () => {
    const { card } = await rendered({ open: true, title: "Invite" }, "#cards");
    const section = card.match(/<section[^>]*>/u)[0];
    const title = card.match(/<h2[^>]*>/u)[0];
    const titleId = title.match(/id="([^"]+)"/u)[1];
    expect([/role="dialog"/u.test(section), /aria-modal="false"/u.test(section), section.includes(`aria-labelledby="${titleId}"`), / tabindex="-1"/u.test(title)])
      .toEqual([true, true, true, true]);
  });
});
