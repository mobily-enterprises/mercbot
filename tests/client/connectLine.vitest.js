import { createSSRApp, h, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CONNECT_LINE_KEY } from "../../src/components/mercbot/connectLine.js";

// Amazing mode's one-account card (D-322): while the shell turns it on, the newest connect card still waiting holds its
// one account line (the Add account step) in place of its Connect; older cards, and every card where it's off, keep
// their Connect.
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false, listenForSignIns: () => () => {} }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const connectCard = (id, status = "waiting") => ({
  id,
  kind: "connect",
  role: "bot",
  authorBotId: "1",
  createdAt: "2026-12-21T10:00:00.000Z",
  body: { app: "Gmail", subtitle: "Let your bot use Gmail for you", footnote: "", button: "Connect", status, task: "read mail" }
});

/** The timeline's first render with these messages: which cards hold the account line, and which their Connect. */
async function cards(messages, on) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { chat: { id: "8", bots: [], people: [] }, messages, me: "7" }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.provide(CONNECT_LINE_KEY, { on: ref(on), cardId: ref(""), busy: shallowRef(false), problem: shallowRef(""), add: async () => {} });
  const html = await renderToString(app);
  return (html.match(/<section class="[^"]*\bmb-connect\b[^"]*"/gu) || []).map((tag) => (tag.includes("mb-connect--line") ? "line" : "connect"));
}

describe("a connect card in amazing mode", () => {
  it("holds the account line in the newest card still waiting, the older ones keeping their Connect", async () => {
    expect(await cards([connectCard("1"), connectCard("2"), connectCard("3", "connected")], true)).toEqual(["connect", "line", "connect"]);
  });

  it("offers Not now beside Connect on every card still waiting, and says Not now on one turned down", async () => {
    const app = createSSRApp({ render: () => h(MercbotTimeline, { chat: { id: "8", bots: [], people: [] }, messages: [connectCard("1"), connectCard("2", "declined")], me: "7" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    const cards = html.split(/<section class="[^"]*\bmb-connect\b/u).slice(1).map((card) => card.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").split("</section>")[0]);
    expect(cards.map((card) => card.replace(/^.*Let your bot use Gmail for you /u, "").trim())).toEqual(["Not now Connect", "Not now"]);
  });

  it("keeps every card's Connect where amazing mode is off", async () => {
    expect(await cards([connectCard("1"), connectCard("2")], false)).toEqual(["connect", "connect"]);
  });
});
