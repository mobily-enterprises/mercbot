import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A Hire card in a room's conversation (plan item 42): the timeline gives it the room it's in, so a bot hired from it
// walks into that room. The card is a stand-in that notes what it was given.
const given = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/MercbotHireCard.vue", async () => {
  const { defineComponent } = await vi.importActual("vue");
  return { default: defineComponent({ props: { chat: { type: Object, default: null } }, setup: (props) => { given.push(props.chat); return () => null; } }) };
});
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false, listenForSignIns: () => () => {} }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const ROOM = { id: "12", kind: "public", title: "Launch party", bots: [], people: [] };
const hire = { id: "5", kind: "hire", role: "bot", authorBotId: "1", createdAt: "2026-12-21T10:00:00.000Z", body: { bots: [], for: { id: "7" } } };

describe("a Hire card in a room's conversation", () => {
  it("is given the room it's in", async () => {
    const app = createSSRApp({ render: () => h(MercbotTimeline, { chat: ROOM, messages: [hire], me: "7" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    await renderToString(app);
    expect(given.map((chat) => chat?.id)).toEqual(["12"]);
  });
});
