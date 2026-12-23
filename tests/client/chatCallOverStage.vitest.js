import { describe, expect, it, vi } from "vitest";
import { elements, rendered } from "./ssrRendered.js";

// A call over the stage (amazing mode, P9): the chat's call bar stays in sight over the stage, as the panel drawn bare
// under the stage marks it to be (`mb-chat__call--over`, drawn above the stage's own layer: stageSurface.vitest.js); a
// panel of its own, in Classic, marks it nothing. The call is on (the panel's `calling`, which a started call sets); the
// timeline and the call bar are stand-ins, the call bar one that wears the class it was given.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ name: "MercbotTimeline", setup: () => () => render("div", { "data-stub": "MercbotTimeline" }) }) };
});
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ name: "MercbotCallBar", setup: () => () => render("div", { "data-stub": "MercbotCallBar" }) }) };
});

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const DIRECT = Object.freeze({
  id: "9", kind: "private", title: "Chef", everyone: false, directBotId: "7", directPerson: null, archivedAt: null, visiting: false,
  madeBy: "1", people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF]
});

/** The classes of the call bar the panel draws during a call, drawn `bare` (under the stage) or not. */
async function callBarClasses(bare) {
  const props = { chat: DIRECT, messages: [], me: "1", columnWidth: 640, bare, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
  const { html } = await rendered(MercbotChatPanel, props, (panel) => {
    panel.calling = true;
  });
  return elements(html, /data-stub="MercbotCallBar"/u).map((bar) => bar.class ?? "");
}

describe("a call in the chat panel", () => {
  it("is marked to be drawn over the stage when the panel is under it, and not in a panel of its own", async () => {
    expect([await callBarClasses(true), await callBarClasses(false)]).toEqual([["mb-chat__call--over"], [""]]);
  });
});
