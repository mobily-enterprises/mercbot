import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { textOf } from "./ssrRendered.js";

// The welcome chat asks the home's general tone on the timeline's own choice card (purpose "home-tone"): its five levels,
// each its own button lettered A to E, with Neutral for the unsure under the question; a card with five options and
// its own "Something else" letters that one F. The app cards are stand-ins that render nothing.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

beforeEach(() => setCurrentHome("rossi"));

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const LEVELS = ["Serious", "Serious but balanced", "Neutral", "Slightly playful", "Very playful"];
const toneCard = (extra = {}) => ({
  id: "5",
  kind: "choice",
  role: "bot",
  authorUserId: null,
  authorBotId: "7",
  createdAt: "2026-12-07T10:00:00.000Z",
  body: {
    purpose: "home-tone",
    question: "How should the bots in this home sound in chats?",
    subline: "Neutral if you're not sure. You can change it, and each bot's own, any time.",
    multi: false,
    options: LEVELS,
    chosen: null,
    ...extra
  }
});

/** Each option button on the card, as [letter, words]. */
async function optionsOf(message) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: { id: "9", kind: "private", directBotId: "7", people: [{ userId: "1", name: "Anna" }], bots: [CHEF] }, messages: [message] }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  const buttons = [...html.matchAll(/<button[^>]*class="mb-choice__option[^"]*"[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) =>
    [textOf(/class="mb-choice__badge"[^>]*>([^<]*)</u.exec(inside)?.[1] || ""), textOf(inside.replace(/<span class="mb-choice__badge"[^>]*>[^<]*<\/span>/u, ""))]);
  return { html, buttons };
}

describe("the welcome chat's tone card", () => {
  it("shows the five levels as buttons lettered A to E", async () => {
    const { buttons } = await optionsOf(toneCard());
    expect(buttons).toEqual(LEVELS.map((level, at) => ["ABCDE"[at], level]));
  });

  it("says under its question to take Neutral when unsure, and that it changes any time", async () => {
    const { html } = await optionsOf(toneCard());
    expect(textOf(/<p class="mb-choice__subline"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1])).toBe("Neutral if you're not sure. You can change it, and each bot's own, any time.");
  });

  it("letters its own answer after five options F", async () => {
    const { buttons } = await optionsOf(toneCard({ openOption: "Something else" }));
    expect(buttons.at(-1)).toEqual(["F", "Something else"]);
  });
});
