import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → Recurring tasks' own actions on each kind of task (D-132): a watch's and an app job's switch, Delete after
// its question, the menu (Open chat or Open app, Edit for a routine its maker may edit, Delete where it may), and the
// note a switch that can't be pressed explains itself with. The routes are stand-ins noting each call.
const server = vi.hoisted(() => ({ calls: [], tasks: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    switchRoutine: async (...args) => { server.calls.push(["switchRoutine", ...args]); },
    removeRoutine: async (...args) => { server.calls.push(["removeRoutine", ...args]); }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    setWatch: async (...args) => { server.calls.push(["setWatch", ...args]); },
    setScriptEnabled: async (...args) => { server.calls.push(["setScriptEnabled", ...args]); },
    removeWatch: async (...args) => { server.calls.push(["removeWatch", ...args]); }
  }
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { recurringTasks: async () => ({ tasks: server.tasks, costScope: "home", others: null, notListedNano: 0 }) }
}));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");

const chef = { id: "7", name: "Chef", color: "#1E86FC", shape: "cloud", archived: false };
const base = { bot: chef, schedule: "Every day at 7:00", nextRunAt: null, lastRunAt: null, why: null, madeByYou: true, cost: null };
const ROUTINE = { ...base, kind: "routine", id: "1", name: "Morning news", where: { chatId: "5", chatTitle: "Team" }, state: "running", can: { pause: true, resume: true, edit: true, delete: true } };
const WATCH = { ...base, kind: "watch", id: "3", name: "Prices", where: { appSlug: "shop", appName: "Shop" }, state: "running", can: { pause: true, resume: true, edit: false, delete: true } };
const JOB = { ...base, kind: "job", id: "s1", key: "nightly", name: "Nightly totals", bot: null, where: { appSlug: "budget", appName: "Budget" }, state: "paused", can: { pause: true, resume: true, edit: false, delete: false } };

/** The section, read with `tasks`, noting what it tells the page. */
async function section(tasks) {
  server.tasks = tasks;
  const told = [];
  const page = bareMount(MercbotSettingsRecurringTasks, {
    onNotify: (message) => told.push(["notify", message]),
    onFailure: (error) => told.push(["failure", error]),
    onOpenChat: (chatId) => told.push(["open-chat", chatId]),
    onOpenApp: (slug) => told.push(["open-app", slug]),
    onEditRoutine: (routine) => told.push(["edit-routine", routine])
  });
  await nextTurn();
  return { page, told };
}

afterEach(() => {
  server.calls = [];
});

describe("a recurring task's switch in Settings", () => {
  it("pauses a watch through its app's watches, and says so", async () => {
    const { page, told } = await section([WATCH]);
    await page.setup.toggle(WATCH);
    expect(server.calls).toEqual([["setWatch", "3", false]]);
    expect(told).toEqual([["notify", "Paused “Prices”"]]);
    page.unmount();
  });

  // A job whose last run failed is still on (recurringTasks.js: state "failing" while enabled, as the server answers it
  // to an owner, can pause and not resume): its switch is on and pauses it.
  it("pauses an app's job whose last run failed, which is still on", async () => {
    const failing = { ...JOB, state: "failing", can: { ...JOB.can, pause: true, resume: false } };
    const { page, told } = await section([failing]);
    expect([page.setup.switchNote(failing), page.setup.switchedOn(failing)]).toEqual(["", true]);
    await page.setup.toggle(failing);
    expect(server.calls).toEqual([["setScriptEnabled", "budget", "nightly", false]]);
    expect(told).toEqual([["notify", "Paused “Nightly totals”"]]);
    page.unmount();
  });

  it("resumes an app's job through that app's job, by its key, and says so", async () => {
    const { page, told } = await section([JOB]);
    await page.setup.toggle(JOB);
    expect(server.calls).toEqual([["setScriptEnabled", "budget", "nightly", true]]);
    expect(told).toEqual([["notify", "Resumed “Nightly totals”"]]);
    page.unmount();
  });
});

describe("Delete in Settings → Recurring tasks, after its question", () => {
  it("deletes a routine, and says so", async () => {
    const { page, told } = await section([ROUTINE]);
    page.setup.deleting = ROUTINE;
    await page.setup.remove();
    expect([server.calls, page.setup.deleting]).toEqual([[["removeRoutine", "1"]], null]);
    expect(told).toEqual([["notify", "Deleted “Morning news”"]]);
    page.unmount();
  });

  it("deletes a watch through its app's watches, and says so", async () => {
    const { page, told } = await section([WATCH]);
    page.setup.deleting = WATCH;
    await page.setup.remove();
    expect(server.calls).toEqual([["removeWatch", "3"]]);
    expect(told).toEqual([["notify", "Deleted “Prices”"]]);
    page.unmount();
  });
});

describe("a recurring task's menu in Settings", () => {
  it("offers a routine its maker may edit Open chat, Edit and Delete", async () => {
    const { page } = await section([ROUTINE]);
    expect(page.setup.menuOf(ROUTINE).map((item) => item.title)).toEqual(["Open chat", "Edit", "Delete"]);
    page.unmount();
  });

  it("offers a routine someone else made no Edit", async () => {
    const { page } = await section([ROUTINE]);
    const notMine = { ...ROUTINE, can: { ...ROUTINE.can, edit: false } };
    expect(page.setup.menuOf(notMine).map((item) => item.title)).toEqual(["Open chat", "Delete"]);
    page.unmount();
  });

  it("offers an app's job only Open app, which opens that app", async () => {
    const { page, told } = await section([JOB]);
    const menu = page.setup.menuOf(JOB);
    menu[0].run();
    expect([menu.map((item) => item.title), told]).toEqual([["Open app"], [["open-app", "budget"]]]);
    page.unmount();
  });

  it("Open chat opens the routine's chat", async () => {
    const { page, told } = await section([ROUTINE]);
    page.setup.menuOf(ROUTINE)[0].run();
    expect(told).toEqual([["open-chat", "5"]]);
    page.unmount();
  });

  it("Edit sends the routine to be edited, with its name and chat", async () => {
    const { page, told } = await section([ROUTINE]);
    page.setup.menuOf(ROUTINE)[1].run();
    expect(told).toEqual([["edit-routine", { id: "1", name: "Morning news", chatId: "5" }]]);
    page.unmount();
  });

  it("Delete asks its question first, deleting nothing yet", async () => {
    const { page } = await section([ROUTINE]);
    page.setup.menuOf(ROUTINE)[2].run();
    expect([page.setup.deleting?.id, server.calls]).toEqual(["1", []]);
    page.unmount();
  });
});

describe("a recurring task's switch that can't be pressed", () => {
  it("says, for an app's job, that only the home's owners and admins switch them", async () => {
    const { page } = await section([JOB]);
    expect(page.setup.switchNote({ ...JOB, can: { ...JOB.can, resume: false } })).toBe("Only the home's owners and admins can switch an app's jobs.");
    page.unmount();
  });

  it("says, for a paused routine, that only the person who set it up can resume it", async () => {
    const { page } = await section([ROUTINE]);
    expect(page.setup.switchNote({ ...ROUTINE, state: "paused", can: { ...ROUTINE.can, resume: false } })).toBe("Only the person who set it up can resume it: it runs as them.");
    page.unmount();
  });

  it("says nothing on a switch that can be pressed", async () => {
    const { page } = await section([ROUTINE]);
    expect(page.setup.switchNote(ROUTINE)).toBe("");
    page.unmount();
  });
});
