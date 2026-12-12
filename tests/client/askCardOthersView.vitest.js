import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { textOf } from "./ssrRendered.js";

// A card for what refused work needs (D-281), for someone other than the person looking, in a chat's timeline as the
// server sends it: its question and words show, and who alone can do it, with nothing to press. The timeline is drawn
// as the server renders a page; the block list is a stand-in blocking nobody, and the app cards, which read the apps'
// routes, are none here.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

beforeEach(() => setCurrentHome("rossi"));

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const ROOM = { id: "9", kind: "public", title: "Forms", directBotId: null, people: [ANNA, BEN], bots: [CHEF] };
const QUESTION = "Agree to the test copy's terms";
const SUBLINE = "This test copy asks you to agree before that step goes through.";
// The card as the server writes it into the chat (meter.js refuseWork's ask) and sends it: for Ben, from Chef.
const CARD = {
  id: "41", kind: "choice", role: "bot", authorUserId: null, authorBotId: "7", createdAt: "2026-11-22T10:00:00.000Z",
  body: {
    purpose: "ask", question: QUESTION, subline: SUBLINE, options: ["Agree"], multi: false, chosen: null,
    ask: { code: "test_terms" }, for: { id: "2", name: "Ben Rossi" }, authorName: "Chef"
  }
};

/** The card's region (the section named by its question) as Anna's timeline draws it. */
async function cardSeenByAnna() {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: ROOM, messages: [CARD] }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
  const [region = ""] = html.match(new RegExp(`<section[^>]*aria-label="${QUESTION}"[^>]*>[\\s\\S]*?</section>`, "u")) ?? [];
  return region;
}

describe("a card in the chat for someone else", () => {
  it("shows its question and words, and says only they can do it", async () => {
    expect(textOf(await cardSeenByAnna())).toBe(`${QUESTION} ${SUBLINE} Only Ben Rossi can do this.`);
  });

  it("draws no button", async () => {
    const region = await cardSeenByAnna();
    expect([region === "", region.match(/<button/gu)]).toEqual([false, null]);
  });
});
