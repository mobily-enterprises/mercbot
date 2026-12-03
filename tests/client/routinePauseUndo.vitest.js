import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A routine paused, on its bot's card or in Settings → Recurring tasks, says so in the snackbar with Undo, which resumes
// it, as the other things that can be put back do (D-237). Resuming is its maker's alone (canResume), so Undo is offered
// only to them: a pause by anyone else says so without it. The routes are stand-ins that record each switch.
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
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { recurringTasks: async () => ({ tasks: sent.tasks, costScope: "home", others: null, notListedNano: 0 }) } }));
const { useBotRoutines } = await import("../../src/components/mercbot/useBotRoutines.js");
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
afterEach(() => {
  sent.switches = [];
});

async function card(routine) {
  sent.routines = [routine];
  const said = [];
  const routines = useBotRoutines({
    bot: () => ({ id: "7" }), chat: () => ({ id: "9" }), tab: ref("details"), news: () => null, onEdit: () => {}, onFailure: () => {},
    onNotify: (message, action) => said.push([message, action])
  });
  await settled();
  return { routines, said };
}

describe("pausing a routine on its bot's card", () => {
  it("says it's paused, with Undo, which resumes it", async () => {
    const { routines, said } = await card({ id: "r1", name: "Morning news", enabled: true, canResume: true });
    await routines.toggleRoutine(routines.routines.value[0]);
    expect(said.map(([message, action]) => [message, action?.label])).toEqual([["Paused “Morning news”", "Undo"]]);
    await said[0][1].handler();
    expect(sent.switches).toEqual([["r1", false], ["r1", true]]);
    expect([routines.routines.value[0].enabled, said[1]]).toEqual([true, ["Resumed “Morning news”", undefined]]);
  });

  it("says it's paused without Undo to someone who can't resume it", async () => {
    const { routines, said } = await card({ id: "r1", name: "Morning news", enabled: true, canResume: false });
    await routines.toggleRoutine(routines.routines.value[0]);
    expect(said).toEqual([["Paused “Morning news”", undefined]]);
  });
});

describe("pausing a routine in Settings → Recurring tasks", () => {
  const weather = (maker) => ({
    kind: "routine", id: "1", name: "Weather", bot: null, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
    nextRunAt: null, lastRunAt: null, state: "running", why: null, madeByYou: maker, cost: null, maker,
    can: { pause: true, resume: false, edit: maker, delete: true }
  });

  it("says it's paused, with Undo, which resumes it", async () => {
    sent.tasks = [weather(true)];
    const said = [];
    const page = bareMount(MercbotSettingsRecurringTasks, { onNotify: (message, action) => said.push([message, action]) });
    await settled();
    await page.setup.toggle(page.setup.list.tasks[0]);
    expect(said.map(([message, action]) => [message, action?.label])).toEqual([["Paused “Weather”", "Undo"]]);
    await said[0][1].handler();
    expect(sent.switches).toEqual([["1", false], ["1", true]]);
    expect([page.setup.list.tasks[0].state, said[1]]).toEqual(["running", ["Resumed “Weather”", undefined]]);
    page.unmount();
  });

  it("says it's paused without Undo to someone who can't resume it", async () => {
    sent.tasks = [weather(false)];
    const said = [];
    const page = bareMount(MercbotSettingsRecurringTasks, { onNotify: (message, action) => said.push([message, action]) });
    await settled();
    await page.setup.toggle(page.setup.list.tasks[0]);
    expect(said).toEqual([["Paused “Weather”", undefined]]);
    page.unmount();
  });
});
