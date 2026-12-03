import { nextTick, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { botsApi } from "../../src/components/mercbot/botsApi.js";
import { libraryNews } from "../../src/components/mercbot/chatView.js";
import { useBotLibrary } from "../../src/components/mercbot/useBotLibrary.js";

// A bot card's Library, open beside the bot's direct chat (MercbotMemberCard.vue): it is read as the tab opens, and again
// only when a card of something that bot made (files, pictures, a chart, a page, a view) is added to the chat or
// rewritten there, never for each message said. GET /bots/:id/library is a stand-in that records each read; the chat's
// messages and its last activity change as the shell changes them as news comes.

vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { library: vi.fn(async () => ({ items: [] })) } }));

/** The card for bot 7 in its direct chat, on its Library tab, and the chat's news. */
function cardOpen() {
  const chat = ref({ id: "4", directBotId: "7", lastActivityAt: "2026-12-01T10:00:00.000Z" });
  const messages = ref([]);
  useBotLibrary({
    bot: () => ({ id: "7" }),
    tab: ref("library"),
    activity: () => libraryNews({ chat: chat.value, messages: messages.value, botId: "7" }),
    onFailure: () => {},
    onMessages: () => {}
  });
  let at = 0;
  /** A message added, the chat's last activity with it. */
  async function said(message) {
    at += 1;
    messages.value = [...messages.value, { id: String(at), ...message }];
    chat.value = { ...chat.value, lastActivityAt: new Date(Date.UTC(2026, 11, 1, 10, 0, at)).toISOString() };
    await nextTick();
  }
  /** A message rewritten in place: a new copy of it, as the shell's replaceMessage puts it. */
  async function rewritten(id, body) {
    messages.value = messages.value.map((message) => (message.id === id ? { ...message, body } : message));
    await nextTick();
  }
  return { said, rewritten };
}

/** How often the Library is read once `count` ordinary messages (the bot's, the person's, another bot's) come. */
async function readsAfter(count) {
  botsApi.library.mockClear();
  const card = cardOpen();
  await nextTick();
  for (let index = 0; index < count; index += 1) {
    const who = [{ authorBotId: "7" }, { authorUserId: "2" }, { authorBotId: "8" }][index % 3];
    await card.said({ kind: "text", role: who.authorUserId ? "user" : "bot", ...who, body: { text: `Message ${index}` } });
  }
  return { card, reads: botsApi.library.mock.calls.length };
}

beforeEach(() => vi.clearAllMocks());

describe("a bot card's Library beside its chat", () => {
  it("is read once for 5 ordinary messages and once for 200", async () => {
    expect((await readsAfter(5)).reads).toBe(1);
    expect((await readsAfter(200)).reads).toBe(1);
  });

  it("is read again for a card of something the bot made, added or rewritten, and not for another bot's", async () => {
    const { card } = await readsAfter(5);
    await card.said({ kind: "files", role: "bot", authorBotId: "7", body: { files: [{ name: "plan.pdf", path: "/files/chat/plan.pdf" }] } });
    expect(botsApi.library.mock.calls.length, "the bot's new file card").toBe(2);
    await card.said({ kind: "chart", role: "bot", authorBotId: "8", body: { title: "Spend" } });
    expect(botsApi.library.mock.calls.length, "another bot's chart").toBe(2);
    await card.rewritten("6", { files: [{ name: "plan.pdf", path: "/files/chat/plan.pdf", pinned: true }] });
    expect(botsApi.library.mock.calls.length, "the bot's card rewritten (pinned)").toBe(3);
    for (const kind of ["pictures", "page", "view"]) await card.said({ kind, role: "bot", authorBotId: "7", body: {} });
    expect(botsApi.library.mock.calls.length, "its pictures, page and view").toBe(6);
  });
});
