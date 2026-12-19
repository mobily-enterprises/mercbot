import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A line naming another chat of the person's (make_app_in_making_apps's "Started it in Making apps", the owner, 19 Dec
// 2026) has an Open beside it, which opens that chat. The block list and the app cards are stand-ins.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const MERCBOT = { chatBotId: "70", botId: "7", name: "Mercbot", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "87", kind: "direct", title: "Mercbot", directBotId: "7", people: [{ userId: "1", name: "Anna Rossi" }], bots: [MERCBOT] };
const STARTED = {
  id: "11", kind: "event", role: "bot", authorUserId: null, authorBotId: "7", createdAt: "2026-12-19T05:58:00.000Z",
  body: { text: "Started it in", name: "Making apps", chatId: "88" }
};

beforeEach(() => setCurrentHome("rossi"));

describe("a line naming another chat", () => {
  it("has an Open that opens that chat", async () => {
    const onOpenChat = vi.fn();
    const { html } = await renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [STARTED], onOpenChat }, {
      drive: (setup) => setup.openLinkedChat(STARTED)
    });
    expect(html.replaceAll("<!---->", "")).toMatch(/Started it in\s*Making apps\s*<button type="button" class="mb-timeline__event-link mb-timeline__event-open" aria-label="Open Making apps">Open<\/button>/u);
    expect(onOpenChat.mock.calls).toEqual([["88"]]);
  });
});
