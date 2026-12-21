import { afterEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// A bot's card (MercbotMemberCard.vue) lists its routines and its watches in one Recurring tasks section (D-132), each
// as the shared row Settings and a chat's details use: the link to all its recurring tasks shows when it has any, and
// deleting a watch asks the one question. The routes are stand-ins noting each call; the parts with screens of their
// own render nothing.
// `refuse`, when set, is the refusal the apps routes give a change.
const server = vi.hoisted(() => ({ routines: [], watches: [], calls: [], refuse: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: () => new Promise(() => {}), library: () => new Promise(() => {}) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesOf: async () => ({ routines: server.routines }),
    routinesIn: async () => ({ routines: server.routines }),
    removeRoutine: async (...args) => { server.calls.push(["removeRoutine", ...args]); }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    watches: async () => ({ watches: server.watches }),
    setWatch: async (...args) => {
      server.calls.push(["setWatch", ...args]);
      if (server.refuse) throw server.refuse;
    },
    removeWatch: async (...args) => {
      server.calls.push(["removeWatch", ...args]);
      if (server.refuse) throw server.refuse;
    }
  }
}));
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
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };
const DAILY_PLAN = { id: "1", name: "Daily plan", schedule: "Every day at 8:00", enabled: true, botId: "7", chatId: "55", chatTitle: "Kitchen", madeBy: "2", canResume: true };
const NEW_ORDERS = { id: "4", name: "New orders", table: "Orders", on: "create", condition: null, enabled: true, botId: "7", chatId: "55", canResume: true };
const THREE_WATCHES = [NEW_ORDERS, { ...NEW_ORDERS, id: "5", name: "Big orders" }, { ...NEW_ORDERS, id: "6", name: "Late orders" }];
const REFUSAL = Object.assign(new Error("Only whoever set this watch up can resume it."), { status: 403 });

/** Chef's card on Details as Anna (2) sees it, beside another chat, once its reads answered. */
const card = () => renderedWithPresses(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF] }, { drive: nextTurn });
/**
 * Chef's card as `card()` draws it, once `act` pressed what the person would on the shared row of the task named `name`,
 * that row telling the card what it did as the card's template has it, and the failures the card passed on.
 */
async function cardAfter(name, act) {
  const failures = [];
  const page = await renderedWithPresses(MercbotMemberCard, {
    member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onFailure: (error) => failures.push(error)
  }, {
    drive: async (shown) => {
      await nextTurn();
      const task = shown.tasks.find((each) => each.name === name);
      const row = await renderedWithPresses(MercbotRecurringTaskRow, {
        task, showChat: true, onChanged: shown.taskChanged, onDeleted: () => shown.taskDeleted(task), onFailure: (error) => failures.push(error)
      });
      await act(row.drawn);
    }
  });
  return { ...page, failures };
}
/** The names of the recurring tasks some HTML shows, in order. */
const taskNames = (html) => wordsIn(html, /class="mb-tasks__title"/u);
/** The labels of the switches some HTML shows. */
const switchLabels = (html) => [...html.matchAll(/<button[^>]*role="switch"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
/** The card's section headings, in order. */
const headings = (html) => wordsIn(html, /class="mb-card__section"/u);

afterEach(() => {
  Object.assign(server, { routines: [], watches: [], calls: [], refuse: null });
  shellPreferences.detailsTab = "details";
});

describe("a bot's recurring tasks on its card", () => {
  it("list its routines and its watches in one Recurring tasks section, each as the shared row", async () => {
    server.routines = [DAILY_PLAN];
    server.watches = [NEW_ORDERS];
    const { html, drawn } = await card();
    expect([
      headings(html),
      drawn.filter((each) => each.name === "MercbotRecurringTaskRow").map((each) => `${each.props.task.kind}:${each.props.task.name}`)
    ]).toEqual([["Chats you share", "Recurring tasks"], ["routine:Daily plan", "watch:New orders"]]);
  });

  it("say a routine paused after five failed runs in a row why it's paused, as Settings does", async () => {
    server.routines = [{ ...DAILY_PLAN, enabled: false, failures: 5 }];
    const { html } = await card();
    expect(wordsIn(html, /class="mb-tasks__why"/u)).toEqual(["Paused after 5 failed runs in a row"]);
  });

  it("name no chat for a task in the chat the card is opened beside, and the chat of one elsewhere", async () => {
    server.routines = [DAILY_PLAN];
    server.watches = [{ ...NEW_ORDERS, chatId: "60" }];
    const kitchen = { id: "55", title: "Kitchen", kind: "public", people: [], bots: [] };
    const garden = { id: "60", title: "Garden", kind: "public", people: [], bots: [] };
    const { html } = await renderedWithPresses(MercbotMemberCard, {
      member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], chat: kitchen, chats: [kitchen, garden]
    }, { drive: nextTurn });
    expect(wordsIn(html, /class="mb-tasks__where"/u)).toEqual(["Garden"]);
  });

  it("link to all of them in Settings for a bot with only watches", async () => {
    server.watches = [NEW_ORDERS];
    const { html } = await card();
    expect(wordsIn(html, /data-recurring-tasks/u)).toEqual(["All of Chef's recurring tasks, with what they cost →"]);
  });

  it("ask the one Delete question before a watch is deleted, and delete it once confirmed", async () => {
    server.watches = [NEW_ORDERS];
    const { drawn } = await card();
    const row = drawn.find((each) => each.name === "MercbotRecurringTaskRow" && each.props.task.kind === "watch");
    row.setup.items().find((item) => item.title === "Delete").run();
    const question = drawn.find((each) => each.name === "MercbotConfirmDialog" && each.props.title === "Delete “New orders”?");
    const asked = [row.setup.deleting, question.props.text, question.props.confirmLabel, [...server.calls]];
    await question.given.onConfirm();
    expect([...asked, server.calls]).toEqual([true, "It stops for good. This can't be undone.", "Delete", [], [["removeWatch", "4"]]]);
  });

  it("take a deleted watch off the card, leaving the others", async () => {
    server.watches = THREE_WATCHES;
    const { html } = await cardAfter("New orders", (drawn) => pressOf(drawn, "MercbotConfirmDialog", "Delete “New orders”?", "onConfirm")());
    expect(taskNames(html)).toEqual(["Big orders", "Late orders"]);
  });

  it("keep a watch whose pause was refused as it was, its switch still offering Pause", async () => {
    server.watches = [NEW_ORDERS];
    server.refuse = REFUSAL;
    const { html, failures } = await cardAfter("New orders", (drawn) => pressOf(drawn, "MercbotSwitch", "Pause “New orders”", "onUpdate:modelValue")(false));
    expect([failures, switchLabels(html)]).toEqual([[REFUSAL], ["Pause “New orders”"]]);
  });

  it("keep a watch whose Delete was refused, its switch still offering Pause", async () => {
    server.watches = [NEW_ORDERS];
    server.refuse = REFUSAL;
    const { html, failures } = await cardAfter("New orders", (drawn) => pressOf(drawn, "MercbotConfirmDialog", "Delete “New orders”?", "onConfirm")());
    expect([failures, switchLabels(html)]).toEqual([[REFUSAL], ["Pause “New orders”"]]);
  });
});
