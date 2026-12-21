import { effectScope, nextTick, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { textOf } from "./ssrRendered.js";

// Settings → Recurring tasks filtered to one chat (D-132), as a chat's details open it: the list the person may see,
// narrowed to that chat's routines and watches under an "Only <chat>" chip, as a bot's card narrows it to its bot; the
// chip cleared shows every task again. Its address is ?settings=recurring-tasks&taskChat=<id> (`chat` already names the
// open chat). The routes are stand-ins, read before the section renders.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotSettingsRecurringTasks" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const listed = vi.hoisted(() => ({ tasks: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { recurringTasks: async () => ({ tasks: listed.tasks, costScope: "home", others: null, notListedNano: 0 }) }
}));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");
const { useShellDialogs } = await import("../../src/components/mercbot/useShellDialogs.js");
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");

const scout = { id: "1", name: "Scout", color: "#1E86FC", shape: "cloud", archived: false };
const task = (fields) => ({
  kind: "routine", id: "1", name: "Weather", bot: scout, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
  nextRunAt: null, lastRunAt: null, state: "running", why: null, madeByYou: true, cost: null,
  can: { pause: true, resume: false, edit: true, delete: true }, ...fields
});
listed.tasks = [
  task({}),
  task({ id: "2", name: "Digest", where: { chatId: "6", chatTitle: "Family" } }),
  task({ kind: "watch", id: "3", name: "New deals", schedule: "When Deals records are added", can: { pause: true, resume: false, edit: false, delete: true } }),
  task({ kind: "job", id: "s1", name: "Close stale deals", bot: null, where: { appSlug: "crm", appName: "CRM" }, can: { pause: true, resume: false, edit: false, delete: false } })
];

/** The section opened filtered to chat 5: what it drew. */
const opened = () => renderedWithPresses(MercbotSettingsRecurringTasks, { chat: "5" });
/** Each task's row drawn, by its key ("routine:1"), in order. */
const rowsOf = (html) => [...html.matchAll(/data-task="([^"]*)"/gu)].map(([, key]) => key);

describe("Settings → Recurring tasks filtered to a chat", () => {
  it("shows only that chat's routines and watches, under an Only <chat> chip", async () => {
    const { html } = await opened();
    expect([rowsOf(html), textOf(/<div class="mb-tasks__only">([\s\S]*?)<\/div>/u.exec(html)?.[1])]).toEqual([["watch:3", "routine:1"], "Only Team"]);
  });

  it("shows every task again once its chip is cleared", async () => {
    const { drawn, setup } = await opened();
    pressOf(drawn, "VChip", "Only Team", "onClick:close")();
    expect(setup.groups.flatMap((group) => group.tasks.map((entry) => `${entry.kind}:${entry.id}`))).toEqual(["routine:2", "watch:3", "routine:1", "job:s1"]);
  });

  it("opens from its address, taskChat, read once and left out of the address", async () => {
    const route = reactive({ query: { chat: "4", settings: "recurring-tasks", taskChat: "5" } });
    const router = { push: vi.fn(), replace: vi.fn((to) => { route.query = to.query; }) };
    const scope = effectScope();
    const dialogs = scope.run(() => useShellDialogs({ route, router }));
    await nextTick();
    expect([dialogs.settingsSection.value, dialogs.settingsTaskChat.value, route.query]).toEqual(["recurring-tasks", "5", { chat: "4", settings: "recurring-tasks" }]);
    scope.stop();
  });

  it("opens from the openSettings command naming the chat", async () => {
    const asked = [];
    const { runCommand } = useSidebarCommands({ open: { settings: (section, how) => asked.push([section, how]) }, reportFailure: () => {} });
    await runCommand({ name: "openSettings", args: { section: "recurring-tasks", chat: "5" } });
    expect(asked).toEqual([["recurring-tasks", { bot: undefined, chat: "5" }]]);
  });
});
