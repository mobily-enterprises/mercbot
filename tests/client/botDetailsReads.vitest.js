import { nextTick, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { botsApi } from "../../src/components/mercbot/botsApi.js";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { detailsNews } from "../../src/components/mercbot/chatView.js";
import { useBotInstructions } from "../../src/components/mercbot/useBotInstructions.js";
import { appsApi } from "../../src/components/apps/appsApi.js";
import { useBotRecurringTasks } from "../../src/components/mercbot/useBotRecurringTasks.js";

// A bot card's Details, open beside its direct chat (MercbotMemberCard.vue): its recurring tasks (its routines and its
// watches) and its instructions are read
// as the tab opens, and again only when Mercbot's own line in the chat may have changed them (a routine set up, changed,
// paused or moved, the bot's additions changed) or a routine ran there, never for each message said. The routes are
// stand-ins that record each read; the chat's messages and last activity change as the shell changes them with news.

vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { instructions: vi.fn(async () => ({ additions: "", canChange: true })) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesIn: vi.fn(async () => ({ routines: [] })) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: vi.fn(async () => ({ watches: [] })) } }));

/** The card for bot 7 in its direct chat, on its Details tab, and the chat's news. */
function cardOpen() {
  const chat = ref({ id: "4", directBotId: "7", lastActivityAt: "2026-12-01T10:00:00.000Z" });
  const messages = ref([]);
  const tab = ref("details");
  const news = () => detailsNews({ chat: chat.value, messages: messages.value });
  useBotRecurringTasks({ bot: () => ({ id: "7" }), chat: () => chat.value, chatTitleOf: () => null, tab, news });
  useBotInstructions({ bot: () => ({ id: "7" }), tab, activity: news, onSaved: () => {}, onFailure: () => {} });
  let at = 0;
  /** A message added, the chat's last activity with it. */
  async function said(message) {
    at += 1;
    messages.value = [...messages.value, { id: String(at), ...message }];
    chat.value = { ...chat.value, lastActivityAt: new Date(Date.UTC(2026, 11, 1, 10, 0, at)).toISOString() };
    await nextTick();
  }
  return { said };
}

const reads = () => [chatsApi.routinesIn.mock.calls.length, appsApi.watches.mock.calls.length, botsApi.instructions.mock.calls.length];

/** The card's reads once `count` ordinary messages (the bot's, the person's, another bot's) come. */
async function readsAfter(count) {
  vi.clearAllMocks();
  const card = cardOpen();
  await nextTick();
  for (let index = 0; index < count; index += 1) {
    const who = [{ authorBotId: "7" }, { authorUserId: "2" }, { authorBotId: "8" }][index % 3];
    await card.said({ kind: "text", role: who.authorUserId ? "user" : "bot", ...who, body: { text: `Message ${index}` } });
  }
  return { card, reads: reads() };
}

beforeEach(() => vi.clearAllMocks());

describe("a bot card's Details beside its chat", () => {
  it("reads its recurring tasks and instructions once for 5 ordinary messages and once for 200", async () => {
    expect((await readsAfter(5)).reads).toEqual([1, 1, 1]);
    expect((await readsAfter(200)).reads).toEqual([1, 1, 1]);
  });

  it("reads them again for Mercbot's own line, and its recurring tasks for a routine's run", async () => {
    const { card } = await readsAfter(5);
    await card.said({ kind: "event", role: "system", body: { text: "Created routine", icon: "routine", name: "Daily plan" } });
    expect(reads(), "a routine set up").toEqual([2, 2, 2]);
    await card.said({ kind: "event", role: "system", body: { text: "Changed Ada's additions" } });
    expect(reads(), "its additions changed").toEqual([3, 3, 3]);
    await card.said({ kind: "text", role: "bot", authorBotId: "7", body: { text: "Here's today's plan.", routine: "12" } });
    expect(reads(), "a routine's run").toEqual([4, 4, 4]);
  });
});
