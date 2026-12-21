import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A routine paused, on its bot's card or in Settings → Recurring tasks, says so in the snackbar with Undo, which resumes
// it, as the other things that can be put back do (D-237). Resuming is its maker's alone (canResume), so Undo is offered
// only to them: a pause by anyone else says so without it. The routes are stand-ins that record each switch; Settings'
// list is read before it renders, as a browser shows it a moment after it opens. The card's row is the shared one
// (MercbotRecurringTaskRow.vue), given the task its card read (useBotRecurringTasks.js), and tells the card each change.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotSettingsRecurringTasks" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const sent = vi.hoisted(() => ({ switches: [], routines: [], tasks: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesIn: async () => ({ routines: sent.routines }),
    switchRoutine: async (id, enabled) => {
      sent.switches.push([id, enabled]);
      const routine = sent.routines.find((entry) => entry.id === id) || { id };
      sent.tasks = sent.tasks.map((task) => (task.id === id ? { ...task, state: enabled ? "running" : "paused", can: { ...task.can, pause: enabled, resume: !enabled && task.maker } } : task));
      return { routine: { ...routine, enabled } };
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: async () => ({ watches: [] }) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { recurringTasks: async () => ({ tasks: sent.tasks, costScope: "home", others: null, notListedNano: 0 }) } }));
const { useBotRecurringTasks } = await import("../../src/components/mercbot/useBotRecurringTasks.js");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");

afterEach(() => {
  sent.switches = [];
});

/** The bot's card's one routine, read as the card reads it, its row drawn and its switch pressed off. */
async function pausedOnCard(routine) {
  sent.routines = [routine];
  const said = [];
  const card = useBotRecurringTasks({ bot: () => ({ id: "7", name: "Chef" }), chat: () => ({ id: "9" }), chatTitleOf: () => null, tab: ref("details"), news: () => null });
  await nextTurn();
  const row = await renderedWithPresses(MercbotRecurringTaskRow, {
    task: card.tasks.value[0], onNotify: (message, action) => said.push([message, action]), onChanged: card.taskChanged
  });
  await pressOf(row.drawn, "MercbotSwitch", "Pause “Morning news”", "onUpdate:modelValue")(false);
  return { card, said };
}

describe("pausing a routine on its bot's card", () => {
  it("says it's paused, with Undo, which resumes it", async () => {
    const { card, said } = await pausedOnCard({ id: "r1", name: "Morning news", enabled: true, canResume: true });
    expect(said.map(([message, action]) => [message, action?.label])).toEqual([["Paused “Morning news”", "Undo"]]);
    await said[0][1].handler();
    expect(sent.switches).toEqual([["r1", false], ["r1", true]]);
    expect([card.tasks.value[0].state, said[1]]).toEqual(["running", ["Resumed “Morning news”", undefined]]);
  });

  it("says it's paused without Undo to someone who can't resume it", async () => {
    const { said } = await pausedOnCard({ id: "r1", name: "Morning news", enabled: true, canResume: false });
    expect(said).toEqual([["Paused “Morning news”", undefined]]);
  });
});

describe("pausing a routine in Settings → Recurring tasks", () => {
  const weather = (maker) => ({
    kind: "routine", id: "1", name: "Weather", bot: null, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
    nextRunAt: null, lastRunAt: null, state: "running", why: null, madeByYou: maker, cost: null, maker,
    can: { pause: true, resume: false, edit: maker, delete: true }
  });

  /** Settings → Recurring tasks drawn, noting what it says; its task's switch pressed off. */
  async function pausedInSettings() {
    const said = [];
    const page = await renderedWithPresses(MercbotSettingsRecurringTasks, { onNotify: (message, action) => said.push([message, action]) });
    await pressOf(page.drawn, "MercbotSwitch", "Pause “Weather”", "onUpdate:modelValue")(false);
    return { page, said };
  }

  it("says it's paused, with Undo, which resumes it", async () => {
    sent.tasks = [weather(true)];
    const { page, said } = await pausedInSettings();
    expect(said.map(([message, action]) => [message, action?.label])).toEqual([["Paused “Weather”", "Undo"]]);
    await said[0][1].handler();
    await nextTurn();
    expect(sent.switches).toEqual([["1", false], ["1", true]]);
    expect([page.setup.list.tasks[0].state, said[1]]).toEqual(["running", ["Resumed “Weather”", undefined]]);
  });

  it("says it's paused without Undo to someone who can't resume it", async () => {
    sent.tasks = [weather(false)];
    const { said } = await pausedInSettings();
    expect(said).toEqual([["Paused “Weather”", undefined]]);
  });
});
