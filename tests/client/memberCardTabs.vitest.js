import { afterEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// A bot's card (MercbotMemberCard.vue) has three tabs, Details, Files and Library: a chat's computer is its chat's, in
// that chat's details (D-197), so the card's Details says when the bot uses the open chat's computer, with Open, and
// says nothing of one where there's none to open. The routes are stand-ins that never answer; the parts with screens
// of their own render nothing.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: () => new Promise(() => {}), library: () => new Promise(() => {}) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesOf: () => new Promise(() => {}), routinesIn: () => new Promise(() => {}) }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: () => new Promise(() => {}) } }));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => none);
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotArchive.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotMain.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotTone.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotGithubReposSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotKnowledgeSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotNotesSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };
// Chef's direct chat with Anna, which Chef leads (D-197).
const DIRECT = { id: "57", kind: "public", title: null, directBotId: "7", leaderBotId: "7", people: [{ userId: "2", name: "Anna" }], bots: [{ chatBotId: "cb7", botId: "7", name: "Chef" }] };

/** Chef's card on Details as Anna (2) sees it, with `props`, noting the computers it opens. */
async function card(props = {}) {
  const opened = [];
  const page = await renderedWithPresses(MercbotMemberCard, {
    member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onOpenComputer: (asked) => opened.push(asked), ...props
  });
  return { ...page, opened };
}

afterEach(() => {
  shellPreferences.detailsTab = "details";
});

describe("a bot's card's tabs", () => {
  it("are Details, Files and Library", async () => {
    const { drawn } = await card({ chat: DIRECT });
    expect(drawn.filter((each) => each.name === "VTab").map((each) => each.words)).toEqual(["Details", "Files", "Library"]);
  });
});

describe("the chat's computer on a bot's card", () => {
  it("opens from Details where the bot leads the open chat", async () => {
    const { drawn, html, opened } = await card({ chat: DIRECT });
    pressOf(drawn, "MercbotPill", "Open this chat's computer")();
    expect([wordsIn(html, /data-chat-computer/u), opened]).toEqual([["Uses this chat's computer Open"], [{ chatId: "57" }]]);
  });

  it("isn't offered beside another chat, where there's none to open", async () => {
    const { drawn, html } = await card();
    expect([wordsIn(html, /data-chat-computer/u), drawn.some((each) => each.attrs["aria-label"] === "Open this chat's computer")]).toEqual([[], false]);
  });
});
