import { afterEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A recurring task's own actions, each kind by its own route (D-132), on the shared row Settings → Recurring tasks, a
// chat's details and a bot's card draw (MercbotRecurringTaskRow.vue, recurringTaskActions.js): a watch's and an app
// job's switch, Delete once its question is answered, the menu (Pause or Resume, Open chat or Open app, Edit for a
// routine its maker may edit, Delete where it may), and the note a switch that can't be pressed explains itself with.
// The routes are stand-ins noting each call.
const server = vi.hoisted(() => ({ calls: [] }));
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
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");
const { menuOf, switchNote, switchedOn } = await import("../../src/components/mercbot/recurringTaskActions.js");

const chef = { id: "7", name: "Chef", color: "#1E86FC", shape: "cloud", archived: false };
const base = { bot: chef, schedule: "Every day at 7:00", nextRunAt: null, lastRunAt: null, why: null, madeByYou: true, cost: null };
const ROUTINE = { ...base, kind: "routine", id: "1", name: "Morning news", where: { chatId: "5", chatTitle: "Team" }, state: "running", can: { pause: true, resume: true, edit: true, delete: true } };
const WATCH = { ...base, kind: "watch", id: "3", name: "Prices", where: { appSlug: "shop", appName: "Shop" }, state: "running", can: { pause: true, resume: true, edit: false, delete: true } };
const JOB = { ...base, kind: "job", id: "s1", key: "nightly", name: "Nightly totals", bot: null, where: { appSlug: "budget", appName: "Budget" }, state: "paused", can: { pause: true, resume: true, edit: false, delete: false } };

/** The row drawn for `task`, noting what it tells its place. */
async function row(task) {
  const told = [];
  const page = await renderedWithPresses(MercbotRecurringTaskRow, {
    task,
    onNotify: (message) => told.push(["notify", message]),
    onFailure: (error) => told.push(["failure", error]),
    onOpenChat: (chatId) => told.push(["open-chat", chatId]),
    onOpenApp: (slug) => told.push(["open-app", slug]),
    onEditRoutine: (routine) => told.push(["edit-routine", routine])
  });
  return { ...page, told };
}
const titles = (task) => menuOf(task, { toggle() {}, open() {}, edit() {}, remove() {} }).map((item) => item.title);
/** The row's menu item titled `title`, picked. */
const pick = (setup, title) => setup.items().find((item) => item.title === title).run();

afterEach(() => {
  server.calls = [];
});

describe("a recurring task's switch", () => {
  it("pauses a watch through its app's watches, and says so", async () => {
    const { drawn, told } = await row(WATCH);
    await pressOf(drawn, "MercbotSwitch", "Pause “Prices”", "onUpdate:modelValue")(false);
    expect(server.calls).toEqual([["setWatch", "3", false]]);
    expect(told).toEqual([["notify", "Paused “Prices”"]]);
  });

  // A job whose last run failed is still on (recurringTasks.js: state "failing" while enabled, as the server answers it
  // to an owner, can pause and not resume): its switch is on and pauses it.
  it("pauses an app's job whose last run failed, which is still on", async () => {
    const failing = { ...JOB, state: "failing", can: { ...JOB.can, pause: true, resume: false } };
    expect([switchNote(failing), switchedOn(failing)]).toEqual(["", true]);
    const { drawn, told } = await row(failing);
    await pressOf(drawn, "MercbotSwitch", "Pause “Nightly totals”", "onUpdate:modelValue")(false);
    expect(server.calls).toEqual([["setScriptEnabled", "budget", "nightly", false]]);
    expect(told).toEqual([["notify", "Paused “Nightly totals”"]]);
  });

  it("resumes an app's job through that app's job, by its key, and says so", async () => {
    const { drawn, told } = await row(JOB);
    await pressOf(drawn, "MercbotSwitch", "Resume “Nightly totals”", "onUpdate:modelValue")(true);
    expect(server.calls).toEqual([["setScriptEnabled", "budget", "nightly", true]]);
    expect(told).toEqual([["notify", "Resumed “Nightly totals”"]]);
  });
});

describe("Delete on a recurring task, once its question is answered", () => {
  it("deletes a routine, and says so", async () => {
    const { drawn, setup, told } = await row(ROUTINE);
    pick(setup, "Delete");
    await pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    expect([server.calls, setup.deleting]).toEqual([[["removeRoutine", "1"]], false]);
    expect(told).toEqual([["notify", "Deleted “Morning news”"]]);
  });

  it("deletes a watch through its app's watches, and says so", async () => {
    const { drawn, setup, told } = await row(WATCH);
    pick(setup, "Delete");
    expect([server.calls, setup.deleting]).toEqual([[], true]);
    await pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    expect([server.calls, setup.deleting]).toEqual([[["removeWatch", "3"]], false]);
    expect(told).toEqual([["notify", "Deleted “Prices”"]]);
  });
});

describe("a recurring task's menu", () => {
  it("offers a routine its maker may edit Pause, Open chat, Edit and Delete", () => {
    expect(titles(ROUTINE)).toEqual(["Pause", "Open chat", "Edit", "Delete"]);
  });

  it("offers a routine someone else made no Edit", () => {
    expect(titles({ ...ROUTINE, can: { ...ROUTINE.can, edit: false } })).toEqual(["Pause", "Open chat", "Delete"]);
  });

  it("offers an app's job Resume and Open app, which opens that app", async () => {
    const { setup, told } = await row(JOB);
    pick(setup, "Open app");
    expect([titles(JOB), told]).toEqual([["Resume", "Open app"], [["open-app", "budget"]]]);
  });

  it("Open chat opens the routine's chat", async () => {
    const { setup, told } = await row(ROUTINE);
    pick(setup, "Open chat");
    expect(told).toEqual([["open-chat", "5"]]);
  });

  it("Edit sends the routine to be edited, with its name and chat", async () => {
    const { setup, told } = await row(ROUTINE);
    pick(setup, "Edit");
    expect(told).toEqual([["edit-routine", { id: "1", name: "Morning news", chatId: "5" }]]);
  });

  it("Delete asks its question first, deleting nothing yet", async () => {
    const { setup } = await row(ROUTINE);
    pick(setup, "Delete");
    expect([setup.deleting, server.calls]).toEqual([true, []]);
  });
});

describe("a recurring task's switch that can't be pressed", () => {
  it("says, for an app's job, that only the home's owners and admins switch them", () => {
    expect(switchNote({ ...JOB, can: { ...JOB.can, resume: false } })).toBe("Only the home's owners and admins can switch an app's jobs.");
  });

  it("says, for a paused routine, that only the person who set it up can resume it", () => {
    expect(switchNote({ ...ROUTINE, state: "paused", can: { ...ROUTINE.can, resume: false } })).toBe("Only the person who set it up can resume it.");
  });

  it("says nothing on a switch that can be pressed", () => {
    expect(switchNote(ROUTINE)).toBe("");
  });
});
