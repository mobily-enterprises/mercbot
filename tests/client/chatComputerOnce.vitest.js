import { defineComponent, h, nextTick, provide, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MERCBOT_CHAT_KEY } from "../../src/components/mercbot/shellChat.js";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// A chat's computer in Chat details (D-197): its status, read again with each of its news, says once that it didn't
// load, not again with each news while it still doesn't; Hand back and Reset pressed twice are sent once; and until its
// status comes, a line in the shape of the status shows, still read as "Loading…". The routes are stand-ins that note
// each call and answer as each test says.
const computer = vi.hoisted(() => ({ reads: 0, answer: null, handBacks: [], resets: [] }));
// The computer's own state stream (the panel follows it) stands in, never moving.
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  computerApi: {
    status: () => {
      computer.reads += 1;
      return computer.answer instanceof Error ? Promise.reject(computer.answer) : computer.answer ? Promise.resolve(computer.answer) : new Promise(() => {});
    },
    handBack: (chatId) => new Promise((resolve) => computer.handBacks.push({ chatId, resolve })),
    reset: (chatId) => new Promise((resolve) => computer.resets.push({ chatId, resolve }))
  }
}));
const { default: MercbotChatComputers } = await import("../../src/components/mercbot/MercbotChatComputers.vue");

beforeEach(() => {
  computer.reads = 0;
  computer.answer = null;
  computer.handBacks = [];
  computer.resets = [];
});
const KITCHEN = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "2", name: "Ben" }], bots: [{ chatBotId: "70", botId: "7", name: "Chef" }], leaderBotId: "7" };
const DOWN = Object.assign(new Error("down"), { status: 503 });

/** Chat details' computer, with its news count the test moves, and what it passed on as failures. */
function shown() {
  const news = ref(0);
  const failures = [];
  const panel = ref(null);
  const page = bareMount(defineComponent({
    setup() {
      provide(MERCBOT_CHAT_KEY, { appendMessages: () => {}, reportFailure: () => {} });
      return () => h(MercbotChatComputers, { ref: panel, chat: KITCHEN, me: "2", computerNews: { 9: news.value }, onFailure: (error) => failures.push(error) });
    }
  }));
  return { news, failures, computers: () => panel.value.$.setupState, unmount: page.unmount };
}

describe("a chat's computer whose status doesn't load", () => {
  it("says so once, not again with each news while it still doesn't, and again after it loaded", async () => {
    computer.answer = DOWN;
    const { news, failures, unmount } = shown();
    await nextTurn();
    news.value += 1;
    await nextTick();
    await nextTurn();
    expect([computer.reads, failures]).toEqual([2, [DOWN]]);
    computer.answer = { state: "awake", signIns: [], control: null };
    news.value += 1;
    await nextTick();
    await nextTurn();
    computer.answer = DOWN;
    news.value += 1;
    await nextTick();
    await nextTurn();
    expect([computer.reads, failures]).toEqual([4, [DOWN, DOWN]]);
    unmount();
  });
});

describe("a chat's computer's Hand back pressed twice", () => {
  it("hands it back once", async () => {
    computer.answer = { state: "awake", signIns: [], control: { userId: "2", name: "Ben" } };
    const { computers, unmount } = shown();
    await nextTurn();
    computers().handBack();
    computers().handBack();
    expect(computer.handBacks.map((entry) => entry.chatId)).toEqual(["9"]);
    unmount();
  });
});

describe("a chat's computer's Reset pressed twice", () => {
  it("resets it once, and takes the next press once the answer came", async () => {
    computer.answer = { state: "awake", signIns: [], control: null };
    const { computers, unmount } = shown();
    await nextTurn();
    computers().reset();
    computers().reset();
    expect(computer.resets.map((entry) => entry.chatId)).toEqual(["9"]);
    computer.resets[0].resolve({ state: "asleep", signIns: [], control: null });
    await nextTurn();
    computers().reset();
    expect(computer.resets.map((entry) => entry.chatId)).toEqual(["9", "9"]);
    unmount();
  });
});

describe("a chat's computer before its status comes", () => {
  it("shows a line in the shape of its status, read as Loading…", async () => {
    const { html } = await rendered(MercbotChatComputers, { chat: KITCHEN, me: "2" }, undefined, { provide: { [MERCBOT_CHAT_KEY]: { appendMessages: () => {}, reportFailure: () => {} } } });
    expect(html).toMatch(/<div class="mb-chat-computer__loading" aria-busy="true"><span class="mb-chat-computer__hidden">Loading…<\/span><div class="v-skeleton-loader /u);
  });
});
