import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { bareMount, bareMountChild } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Chat details reads the chat's routines for its Chat tab, which shows them, the first time that tab shows for the
// chat: opened on Files or Computer it reads none, and going back and forth between tabs reads them once (Speed pass,
// M2-5). The routines route is a stand-in that counts its reads; the files and computer screens are stand-ins.
const reads = vi.hoisted(() => []);
// A routine switched or deleted answers when the test says (`answers`); each chat's routines are `listed`'s, the `held`
// chat's once the test lets them come (`release`).
const server = vi.hoisted(() => ({ listed: {}, answers: [], held: null, release: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesIn: (chatId) => {
      reads.push(chatId);
      const answer = { routines: server.listed[chatId] || [] };
      return server.held === chatId ? new Promise((resolve) => { server.release = () => resolve(answer); }) : Promise.resolve(answer);
    },
    switchRoutine: (id, enabled) => new Promise((resolve) => server.answers.push(() => resolve({ routine: { id, enabled } }))),
    removeRoutine: (id) => new Promise((resolve) => server.answers.push(() => resolve({ deleted: id })))
  }
}));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));
const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");

const chat = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, madeBy: "2", people: [{ userId: "2", name: "Anna" }], bots: [] };

afterEach(() => {
  reads.length = 0;
  server.listed = {};
  server.answers = [];
  server.held = null;
  shellPreferences.detailsTab = "details";
});

describe("chat details' routines", () => {
  it("are read only once the Chat tab shows, and once for the chat however often it shows again", async () => {
    shellPreferences.detailsTab = "files";
    const details = bareMount(MercbotChatDetails, { chat, me: "2", homeName: "Rossi family" });
    await nextTick();
    expect(reads).toEqual([]);
    details.setup.tab = "details";
    await nextTick();
    details.setup.tab = "computer";
    await nextTick();
    details.setup.tab = "details";
    await nextTick();
    expect(reads).toEqual(["9"]);
    details.unmount();
  });
});

// Quality pass: a routine switched or deleted in one chat, whose answer comes once another chat's details show, changes
// nothing there and says nothing went wrong: the change was made.
describe("a routine's change answering after another chat opened", () => {
  it("leaves the other chat's routines as they are, and reports no failure", async () => {
    const weekly = { id: "r1", name: "Weekly shop", enabled: true, schedule: "Mondays", botId: "4", canResume: true };
    const daily = { id: "r2", name: "Daily news", enabled: true, schedule: "Every day", botId: "4", canResume: true };
    server.listed = { 9: [weekly], 10: [daily] };
    const failures = [];
    const props = reactive({ chat, me: "2", homeName: "Rossi family", onFailure: (error) => failures.push(error) });
    const details = bareMountChild(MercbotChatDetails, () => props);
    await nextTurn();
    const shown = details.state();
    shown.switchRoutine(weekly);
    shown.deletingRoutine = weekly;
    shown.deleteRoutine();
    server.held = "10";
    props.chat = { ...chat, id: "10", title: "Garden" };
    await nextTick();
    for (const answer of server.answers) answer();
    await nextTurn();
    server.release();
    await nextTurn();
    expect([failures, shown.routines]).toEqual([[], [daily]]);
    details.unmount();
  });
});
