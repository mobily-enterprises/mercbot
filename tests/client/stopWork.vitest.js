import { createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// Stop on the bot's working line (D-172): the person a bot works for sees Stop beside its status, a button named for
// the bots it stops, outside the line a screen reader reads out as it changes; nobody else sees it. Pressing it asks the
// server, which may find nothing left to stop or refuse a Stop that isn't theirs: either is said. Rendered as the server
// renders a page; the chat routes are stand-ins.
const api = vi.hoisted(() => ({ stopWork: vi.fn() }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { stopWork: api.stopWork, blocked: async () => ({ blocked: [], people: [] }) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");
const { useChatActions } = await import("../../src/components/mercbot/useChatActions.js");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false, waitingTask: null };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [CHEF, SHOPPER] };
const face = (bot) => ({ id: bot.botId, name: bot.name, color: bot.color, shape: bot.shape, archivedAt: null });

beforeEach(() => {
  // The working bots' live screens under the line (D-187) listen for their computers' state.
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  setCurrentHome("rossi");
  api.stopWork.mockReset();
});

/** The status line's HTML, for Anna (person 1), without the scoped styles' marks and the fragments' comments. */
async function statusLine(props) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: KITCHEN, messages: [], status: "Opening facebook.com…", ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const html = (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[[\]]-->/gu, "");
  return html.slice(html.indexOf('<div class="mb-status mb-timeline__item mb-timeline__item--turn"'));
}
const stopIn = (html) => /<button[^>]*mb-status__stop[^>]*>[^<]*<\/button>/u.exec(html)?.[0] ?? null;

describe("Stop on the working line", () => {
  it("shows the person a bot works for a Stop button named for the bot, beside the line read out as it changes", async () => {
    const html = await statusLine({ statusBots: [face(CHEF)], stoppable: true });
    const stop = stopIn(html);
    expect(stop, "a native button, so Tab and Enter reach it").toMatch(/^<button type="button"/u);
    expect(stop).toContain('aria-label="Stop Chef"');
    expect(stop).toContain("mb-set-pill");
    expect(stop).toMatch(/>Stop<\/button>$/u);
    // The line (its faces and step) is the live region; the button is beside it, not in what is read out.
    expect(html, "the row itself isn't read out").toMatch(/^<div class="mb-status mb-timeline__item mb-timeline__item--turn">/u);
    expect(html).toMatch(/<span class="mb-status__line" role="status">/u);
    expect(html.match(/role="status"/gu)).toHaveLength(1);
    expect(html.replaceAll("<!---->", "")).toMatch(/Opening facebook\.com…<\/span><\/span><button/u);
  });

  it("names every bot it stops", async () => {
    expect(stopIn(await statusLine({ statusBots: [face(CHEF), face(SHOPPER)], stoppable: true }))).toContain('aria-label="Stop Chef and Shopper"');
  });

  it("isn't there for someone the working bot doesn't work for", async () => {
    const html = await statusLine({ statusBots: [face(CHEF)], stoppable: false });
    expect(html).toContain("Opening facebook.com…");
    expect(stopIn(html)).toBe(null);
  });
});

describe("whom a working bot works for, as the page follows it", () => {
  const store = () => ({ knowsChat: () => true, chatsNow: () => [], updateChat: vi.fn(), dropChat: vi.fn(), mergeChats: vi.fn(), messagesByChat: ref({ 9: [] }) });

  it("follows the working events: Stop is the person's while their bot works, and goes once it stops", () => {
    const work = useChatWork({ store: store() });
    work.botWorking("9", "7", true, "2");
    expect([work.worksFor("9", "2"), work.worksFor("9", "1")]).toEqual([true, false]);
    work.botWorking("9", "8", true, "1");
    expect([work.worksFor("9", "2"), work.worksFor("9", "1")]).toEqual([true, true]);
    work.botWorking("9", "7", false);
    expect([work.worksFor("9", "2"), work.worksFor("9", "1")]).toEqual([false, true]);
    expect(work.worksFor("9", ""), "nobody signed in has no Stop").toBe(false);
  });

  it("reads it with the chat, for a page opened while the bot works", () => {
    const work = useChatWork({ store: store() });
    work.chatFromServer([{ id: "9", bots: [{ botId: "7", working: { status: "Opening facebook.com…", at: null, forUserId: "1" } }] }], { whole: true });
    expect([work.worksFor("9", "1"), work.worksFor("9", "2")]).toEqual([true, false]);
  });
});

describe("pressing Stop", () => {
  function actions() {
    const said = { notices: [], failures: [] };
    const made = useChatActions({
      currentChat: ref(KITCHEN),
      store: { messagesByChat: ref({}), updateChat: () => {}, appendMessages: () => {}, replaceMessage: () => {}, removeMessage: () => {} },
      work: { playMood: () => {}, requestReply: async () => {}, describeWork: () => {} },
      reportFailure: (text) => said.failures.push(text),
      notify: (text) => said.notices.push(text),
      openAddBots: () => {},
      me: () => "1"
    });
    return { made, said };
  }

  it("asks the server to stop the chat's work, and says nothing more when it stopped some", async () => {
    const { made, said } = actions();
    api.stopWork.mockResolvedValue({ stopped: 1 });
    await made.stopWork("9");
    expect(api.stopWork).toHaveBeenCalledWith("9");
    expect(said).toEqual({ notices: [], failures: [] });
  });

  it("says when nothing was left that Stop ends", async () => {
    const { made, said } = actions();
    api.stopWork.mockResolvedValue({ stopped: 0 });
    await made.stopWork("9");
    expect(said.notices).toEqual(["Nothing here was running that Stop can end. A request between bots or a discussion stops from its own card."]);
  });

  it("says why the server refused it", async () => {
    const { made, said } = actions();
    api.stopWork.mockRejectedValueOnce(Object.assign(new Error("Only the person a bot is working for can stop it."), { status: 403, code: "bots_stop_not_yours" }));
    await made.stopWork("9");
    expect(said).toEqual({ notices: [], failures: ["Only the person a bot is working for can stop it."] });
  });

  it("says it couldn't stop it when the request failed on the way", async () => {
    const { made, said } = actions();
    api.stopWork.mockRejectedValueOnce(new Error("Network down"));
    await made.stopWork("9");
    expect(said).toEqual({ notices: [], failures: ["That couldn't be stopped. Try again."] });
  });
});
