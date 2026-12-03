import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The chat panel with no chat open (D4): while the shell still reads the home's chats and members it holds the chat's
// shape, never saying there are none; with chats, none of them open, it says to open one; and only with none at all does
// it say there are none, offering a room and bots. The timeline is a stand-in.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ name: "MercbotTimeline", setup: () => () => render("div", { "data-stub": "MercbotTimeline" }) }) };
});

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

/** The panel's HTML with no chat open, as Anna sees it, its apostrophes as written. */
async function panel(extra = {}) {
  const props = { chat: null, messages: [], me: "1", homeName: "Rossi family", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {}, ...extra };
  const app = createSSRApp({ render: () => h(MercbotChatPanel, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replaceAll("&#39;", "'");
}
const text = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();

describe("the chat panel with no chat open", () => {
  it("holds the chat's shape while the home's chats and members load, saying nothing about there being none", async () => {
    const html = await panel({ loading: true });
    expect(html).toContain('class="mb-chat__loading"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="Loading your chats"');
    expect(html).toContain("v-skeleton-loader");
    expect(html).toContain('class="mb-chat__loading-composer"');
    expect(text(html)).toBe("");
  });

  it("with chats, none of them open, says to open one rather than that there are none", async () => {
    const said = text(await panel({ hasChats: true }));
    expect(said).toBe("No chat open Open a chat in the sidebar, start a room in Rossi family, or open a person or a bot to talk with them. New room Add bots");
  });

  it("with no chats at all says there are none yet and offers a new room and bots", async () => {
    const said = text(await panel());
    expect(said).toBe("No chats yet Start a room in Rossi family, or open a person or a bot in the sidebar to talk with them. New room Add bots");
  });
});

// A phone's chat header: its drawer button says when another chat has news, as its dot does, since a button's name is
// all a screen reader reads of it.
describe("a phone's drawer button", () => {
  const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
  const drawer = (html) => /<button[^>]*aria-label="(Your chats[^"]*)"/u.exec(html)?.[1];

  it("is named as having news when another chat has some, and plainly otherwise", async () => {
    expect(drawer(await panel({ chat: CHAT, phone: true, otherNews: true }))).toBe("Your chats, new messages");
    expect(drawer(await panel({ chat: CHAT, phone: true }))).toBe("Your chats");
  });
});

// A room's Invite says its word in the header, on a computer and a phone, as Leave room does beside it: an icon alone
// left people looking for how to bring someone in (UX pass, the walk).
describe("a room's Invite in its header", () => {
  const ROOM = { id: "9", kind: "public", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
  const invite = (html) => /<button[^>]*class="[^"]*mb-chat__invite[^"]*"[^>]*>([\s\S]*?)<\/button>/u.exec(html)?.[1];

  it("is a labelled button reading Invite, on a computer and on a phone", async () => {
    for (const phone of [false, true]) expect(text(invite(await panel({ chat: ROOM, phone })) ?? "")).toBe("Invite");
  });
});
