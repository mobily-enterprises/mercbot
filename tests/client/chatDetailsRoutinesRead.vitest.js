import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { bareMount, bareMountChild } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { textOf } from "./ssrRendered.js";

// Chat details reads the chat's routines for its Chat tab, which shows them, the first time that tab shows for the
// chat: opened on Files or Computer it reads none, and going back and forth between tabs reads them once (Speed pass,
// M2-5); another chat opened there reads its own. The routines route is a stand-in that counts its reads; the files and
// computer screens are stand-ins.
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
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");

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

  it("are read again for another chat when it opens on the Chat tab", async () => {
    const props = reactive({ chat, me: "2", homeName: "Rossi family" });
    const details = bareMountChild(MercbotChatDetails, () => props);
    await nextTick();
    props.chat = { ...chat, id: "10", title: "Garden" };
    await nextTick();
    expect(reads).toEqual(["9", "10"]);
    details.unmount();
  });
});

// Quality pass: a routine switched or deleted in one chat, on its shared row, whose answer comes once another chat's
// details show, changes nothing there and says nothing went wrong: the change was made.
describe("a routine's change answering after another chat opened", () => {
  it("leaves the other chat's routines as they are, and reports no failure", async () => {
    const weekly = { id: "r1", name: "Weekly shop", enabled: true, schedule: "Mondays", botId: "4", canResume: true };
    const bins = { id: "r3", name: "Bins", enabled: true, schedule: "Thursdays", botId: "4", canResume: true };
    const daily = { id: "r2", name: "Daily news", enabled: true, schedule: "Every day", botId: "4", canResume: true };
    server.listed = { 9: [weekly, bins], 10: [daily] };
    const failures = [];
    const shownChat = reactive({ ...chat });
    const { html } = await renderedWithPresses(MercbotChatDetails, { chat: shownChat, me: "2", homeName: "Rossi family", onFailure: (error) => failures.push(error) }, {
      drive: async (shown) => {
        await nextTurn();
        // Kitchen reno's rows, telling the details what they did as its template has them: Weekly shop paused and Bins
        // deleted, both answering later.
        const rowOf = (task) => renderedWithPresses(MercbotRecurringTaskRow, {
          task, showBot: true, hereChatId: "9", onChanged: shown.changedTask, onDeleted: shown.deletedTask, onFailure: (error) => failures.push(error)
        });
        const [weeklyRow, binsRow] = await Promise.all(shown.routines.map(rowOf));
        const switched = pressOf(weeklyRow.drawn, "MercbotSwitch", "Pause “Weekly shop”", "onUpdate:modelValue")(false);
        const removed = pressOf(binsRow.drawn, "MercbotConfirmDialog", "Delete “Bins”?", "onConfirm")();
        // Garden opens, and its routines are read, as the details' watch does, before the changes answer.
        server.held = "10";
        Object.assign(shownChat, { id: "10", title: "Garden" });
        shown.loadRoutines();
        for (const answer of server.answers) answer();
        await Promise.all([switched, removed]);
        server.release();
        await nextTurn();
      }
    });
    const routines = /<section[^>]*aria-label="Recurring tasks">([\s\S]*?)<\/section>/u.exec(html)?.[1];
    expect([failures, textOf(routines), [...routines.matchAll(/aria-label="([^"]*)"/gu)].map(([, label]) => label)]).toEqual([
      [],
      "Recurring tasks Daily news Routine A bot Every day See all, with what they cost →",
      ["Pause “Daily news”", "More for Daily news", "See all, with what they cost"]
    ]);
  });
});
