import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A page's name linked in a bot's reply (MercbotTimeline.vue, richText.js) opens the page in place of the chat (D-74),
// whether the link holds the page's whole path or only what's after its folder, as replies saved before 2026-12-18 hold
// it: that one, followed as an address, opened /w/Pages/<page>, a "Not found." tab. The block list and the app cards are
// stand-ins; a press on the link is the timeline's own listener, called with the element pressed.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const MERCBOT = { chatBotId: "70", botId: "7", name: "Mercbot", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "87", kind: "direct", title: "Mercbot", directBotId: "7", people: [{ userId: "1", name: "Anna Rossi" }], bots: [MERCBOT] };
const at = "2026-12-19T05:58:00.000Z";
const PAGE = "/files/bot/Pages/sunday-morning-in-perth.html";
const shared = { id: "11", kind: "event", role: "bot", authorUserId: null, authorBotId: "7", body: { text: "Shared", name: "sunday-morning-in-perth.html" }, createdAt: at };
const pageCard = { id: "12", kind: "page", role: "bot", authorUserId: null, authorBotId: "7", body: { path: PAGE, title: "Sunday morning in Perth" }, createdAt: at };
const reply = (text) => ({ id: "13", kind: "text", role: "bot", authorUserId: null, authorBotId: "7", body: { text }, createdAt: at });

beforeEach(() => setCurrentHome("rossi"));

/** A press on the reply's link: the element pressed, as the browser finds it from the target, and the page opened. */
async function pressed(text, link) {
  const onOpenPage = vi.fn();
  const message = reply(text);
  const event = { target: { closest: (selectors) => (selectors in link ? { dataset: link[selectors] } : null) }, preventDefault: vi.fn() };
  const { html } = await renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [shared, pageCard, message], onOpenPage }, {
    drive: (setup) => setup.clickRich(event, message)
  });
  return { html, onOpenPage, event };
}

describe("a page's name linked in a reply", () => {
  it("opens the page by its whole path", async () => {
    const { onOpenPage, event } = await pressed(`[Sunday morning in Perth](${PAGE})`, { "[data-page]": { page: PAGE } });
    expect(onOpenPage.mock.calls).toEqual([[{ path: PAGE, botId: "7", chatId: "87" }]]);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("opens the page named by the chat's card when the link keeps only what's after its folder, never the app's /w/Pages/ address", async () => {
    const { html, onOpenPage, event } = await pressed("[Sunday morning in Perth](Pages/sunday-morning-in-perth.html)", {
      "[data-page-name]": { pageName: "Pages/sunday-morning-in-perth.html" }
    });
    expect(html).toContain('data-page-name="Pages/sunday-morning-in-perth.html"');
    expect(html).not.toContain('href="Pages/');
    expect(onOpenPage.mock.calls).toEqual([[{ path: PAGE, botId: "7", chatId: "87" }]]);
    expect(event.preventDefault).toHaveBeenCalled();
  });
});
