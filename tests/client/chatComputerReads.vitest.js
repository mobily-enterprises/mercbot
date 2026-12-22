import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { MERCBOT_CHAT_KEY } from "../../src/components/mercbot/shellChat.js";

// A chat's computer in its details and in a direct chat's bot card (D14, D16, D-197) reads its status again each time the
// shell's news count for that computer moves. Its reads answer when the test says, in any order: what it shows is the
// computer as the last read asked for has it; Reset's answer is newer than any read asked before it.
const reads = vi.hoisted(() => []);
const resets = vi.hoisted(() => []);
// The computer's own state stream (the panel follows it) stands in, never moving.
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  computerApi: {
    status: (chatId) => new Promise((resolve) => reads.push({ chatId, answer: resolve })),
    reset: (chatId) => new Promise((resolve) => resets.push({ chatId, answer: resolve }))
  }
}));
vi.mock("../../src/components/mercbot/MercbotChatComputer.vue", () => ({ default: { render: () => null } }));

const { default: MercbotChatComputers } = await import("../../src/components/mercbot/MercbotChatComputers.vue");
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };

/** The computer's part mounted with props the test changes as the shell would; `part()` is its own refs. */
function mountPart(props) {
  const mounted = bareMountChild(MercbotChatComputers, () => props, { [MERCBOT_CHAT_KEY]: { appendMessages: () => {}, reportFailure: () => {} } });
  return { part: mounted.state, unmount: mounted.unmount };
}

describe("a chat's computer read again", () => {
  it("shows the computer as the newest read has it, when an older read answers after it", async () => {
    reads.length = 0;
    const props = reactive({ chat: { id: "9", people: [], bots: [CHEF] }, me: "2", computerNews: {} });
    const computer = mountPart(props);
    props.computerNews = { 9: 1 };
    await promiseSteps();
    expect(reads.map((read) => read.chatId)).toEqual(["9", "9"]);
    reads[1].answer({ state: "awake", control: { userId: "2", name: "Ben" }, signIns: [] });
    await promiseSteps();
    reads[0].answer({ state: "asleep", control: null, signIns: [] });
    await promiseSteps();
    expect(computer.part().status).toEqual({ state: "awake", control: { userId: "2", name: "Ben" }, signIns: [] });
    computer.unmount();
  });

  it("shows the computer as Reset answers, when a read asked before the reset answers after it", async () => {
    reads.length = 0;
    resets.length = 0;
    const props = reactive({ chat: { id: "9", people: [], bots: [CHEF] }, me: "2", computerNews: {} });
    const computer = mountPart(props);
    await promiseSteps();
    const resetting = computer.part().reset();
    reads[0].answer({ state: "awake", control: { userId: "1", name: "Anna" }, signIns: [] });
    resets[0].answer({ state: "asleep", control: null, signIns: [] });
    await resetting;
    await promiseSteps();
    expect(computer.part().status).toEqual({ state: "asleep", control: null, signIns: [] });
    computer.unmount();
  });

  it("shows the computer as Reset answers, when the reset answers first and the older read after it", async () => {
    reads.length = 0;
    resets.length = 0;
    const props = reactive({ chat: { id: "9", people: [], bots: [CHEF] }, me: "2", computerNews: {} });
    const computer = mountPart(props);
    await promiseSteps();
    const resetting = computer.part().reset();
    resets[0].answer({ state: "asleep", control: null, signIns: [] });
    await resetting;
    reads[0].answer({ state: "awake", control: { userId: "1", name: "Anna" }, signIns: [] });
    await promiseSteps();
    expect(computer.part().status).toEqual({ state: "asleep", control: null, signIns: [] });
    computer.unmount();
  });
});
