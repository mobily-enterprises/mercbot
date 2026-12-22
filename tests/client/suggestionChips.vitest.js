import { createSSRApp, h, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { bareMountChild } from "./bareMount.js";

// Suggested replies (suggest_replies): in amazing mode, up to three chips under Mercbot's newest reply that carries them,
// each sending its words as the person's message when tapped. Only the newest bot reply has them, and only until the
// person writes; Classic shows none.
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false, listenForSignIns: () => () => {} }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHAT = { id: "8", bots: [], people: [] };
const at = "2026-12-21T10:00:00.000Z";
const botSays = (id, text, suggestions) => ({
  id, kind: "text", role: "bot", authorBotId: "1", createdAt: at, body: { text, ...(suggestions ? { suggestions } : {}) }
});
const personSays = (id, text) => ({ id, kind: "text", role: "user", authorUserId: "7", createdAt: at, body: { text } });
const host = (on) => ({ element: shallowRef(null), on: ref(on) });
const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });

/** The chips the timeline draws for these messages: the words of each, by the message they're under. */
async function chips(messages, on = true) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { chat: CHAT, messages, me: "7" }) });
  app.use(vuetify());
  app.provide(CHAT_CARD_HOST_KEY, host(on));
  const html = await renderToString(app);
  return html.split(/data-message-id="/u).slice(1).flatMap((item) => {
    const id = item.slice(0, item.indexOf('"'));
    const words = [...item.matchAll(/<button[^>]*class="mb-suggestion"[^>]*>([^<]*)<\/button>/gu)].map((match) => match[1].trim());
    return words.length ? [{ id, words }] : [];
  });
}

describe("suggested replies", () => {
  it("shows the newest bot reply's suggestions as chips under it, and an older reply's none", async () => {
    expect(await chips([
      botSays("1", "Hello!", ["Yes", "No"]),
      personSays("2", "Yes"),
      botSays("3", "All set. What next?", ["Make an app", "Connect my email", "Start a room"])
    ])).toEqual([{ id: "3", words: ["Make an app", "Connect my email", "Start a room"] }]);
  });

  it("shows them under the newest reply with cards after it, until a newer bot reply without any", async () => {
    const files = { id: "4", kind: "files", role: "bot", authorBotId: "1", createdAt: at, body: { files: [] } };
    expect(await chips([botSays("3", "Here it is.", ["Open it"]), files])).toEqual([{ id: "3", words: ["Open it"] }]);
    expect(await chips([botSays("3", "Here it is.", ["Open it"]), botSays("5", "Anything else?")])).toEqual([]);
  });

  it("takes them away once the person has written after the reply", async () => {
    expect(await chips([botSays("3", "What next?", ["Make an app"]), personSays("4", "Something else")])).toEqual([]);
  });

  it("shows none in Classic", async () => {
    expect(await chips([botSays("3", "What next?", ["Make an app"])], false)).toEqual([]);
  });

  it("sends a tapped chip's words as the person's message", () => {
    const onSay = vi.fn();
    const messages = [botSays("3", "What next?", ["Make an app"])];
    const { state, unmount } = bareMountChild(MercbotTimeline, () => ({ chat: CHAT, messages, me: "7", onSay }), { [CHAT_CARD_HOST_KEY]: host(true) }, [vuetify()]);
    state().sendSuggestion("Make an app");
    expect(onSay).toHaveBeenCalledWith("Make an app");
    unmount();
  });
});
