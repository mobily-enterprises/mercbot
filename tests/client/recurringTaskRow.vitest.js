import { afterEach, describe, expect, it, vi } from "vitest";
import { menusIn } from "./menuPattern.js";
import { mountedForKeys } from "./keyPresses.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// One recurring task's row (D-132), the same in Settings, a chat's details and a bot's card: its ⋯ menu offers what each
// kind's rules (`can`) allow, Delete asks the one question, and a pause offers Undo (D-237), which resumes it. Menus are
// drawn in place, open; the routes are stand-ins noting each call.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
// `answer` is when the routes answer: at once, unless a test holds it.
const server = vi.hoisted(() => ({ calls: [], answer: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    switchRoutine: async (...args) => { server.calls.push(["switchRoutine", ...args]); await server.answer; },
    removeRoutine: async (...args) => { server.calls.push(["removeRoutine", ...args]); await server.answer; }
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
const ROW = new URL("../../src/components/mercbot/MercbotRecurringTaskRow.vue", import.meta.url);

const chef = { id: "7", name: "Chef", color: "#1E86FC", shape: "cloud", archived: false };
const base = { bot: chef, schedule: "Every day at 7:00", nextRunAt: null, lastRunAt: null, why: null, cost: null };
const ROUTINE = { ...base, kind: "routine", id: "1", name: "Morning news", where: { chatId: "5", chatTitle: "Team" }, state: "running", madeByYou: true, can: { pause: true, resume: false, edit: true, delete: true } };
const WATCH = { ...base, kind: "watch", id: "3", name: "Prices", where: { chatId: "5", chatTitle: "Team" }, state: "running", madeByYou: true, can: { pause: true, resume: false, edit: false, delete: true } };
const JOB = { ...base, kind: "job", id: "s1", key: "nightly", name: "Nightly totals", bot: null, where: { appSlug: "budget", appName: "Budget" }, state: "paused", madeByYou: false, can: { pause: false, resume: true, edit: false, delete: false } };

/** The ⋯ menu's items as a screen reader meets them: [role, words]. */
const menuOf = async (task, props = {}) => menusIn((await renderedWithPresses(MercbotRecurringTaskRow, { task, ...props })).html)[0].items;

/** The row drawn, noting what it tells its place, after `drive` on its own state. */
async function row(task, drive = () => {}) {
  const told = [];
  const page = await renderedWithPresses(MercbotRecurringTaskRow, {
    task,
    onNotify: (message, action) => told.push([message, action]),
    onFailure: (error) => told.push(["failure", error])
  }, { drive });
  return { ...page, told };
}
/** The first component drawn named `name`: its props. */
const propsOf = (drawn, name) => drawn.find((each) => each.name === name).props;

/** The routes' answers held until the returned function lets them through. */
function holdAnswers() {
  let answer;
  server.answer = new Promise((resolve) => { answer = resolve; });
  return answer;
}

afterEach(() => {
  Object.assign(server, { calls: [], answer: null });
});

describe("a recurring task's ⋯ menu", () => {
  it("offers a routine its maker may edit Pause, Open chat, Edit and Delete", async () => {
    expect(await menuOf(ROUTINE)).toEqual([["menuitem", "Pause"], ["menuitem", "Open chat"], ["menuitem", "Edit"], ["menuitem", "Delete"]]);
  });

  it("offers a paused routine someone else made only Open chat and Delete", async () => {
    const notMine = { ...ROUTINE, state: "paused", madeByYou: false, can: { pause: false, resume: false, edit: false, delete: true } };
    expect(await menuOf(notMine)).toEqual([["menuitem", "Open chat"], ["menuitem", "Delete"]]);
  });

  it("offers a watch Pause, Open chat and Delete, never Edit", async () => {
    expect(await menuOf(WATCH)).toEqual([["menuitem", "Pause"], ["menuitem", "Open chat"], ["menuitem", "Delete"]]);
  });

  it("offers no Open chat for a task in the chat it's shown beside", async () => {
    expect(await menuOf(ROUTINE, { hereChatId: "5" })).toEqual([["menuitem", "Pause"], ["menuitem", "Edit"], ["menuitem", "Delete"]]);
  });

  it("offers no Open chat for a watch with no chat", async () => {
    expect(await menuOf({ ...WATCH, where: { chatId: null, chatTitle: null } })).toEqual([["menuitem", "Pause"], ["menuitem", "Delete"]]);
  });

  it("offers an app's job its owner may switch Resume and Open app, never Delete", async () => {
    expect(await menuOf(JOB)).toEqual([["menuitem", "Resume"], ["menuitem", "Open app"]]);
  });

  it("offers a member an app's job only Open app", async () => {
    expect(await menuOf({ ...JOB, can: { pause: false, resume: false, edit: false, delete: false } })).toEqual([["menuitem", "Open app"]]);
  });
});

describe("where a recurring task's menu opens", () => {
  it("opens from its ⋯ button, named for the task, under that button", async () => {
    const { html, drawn } = await row(ROUTINE);
    const menu = menusIn(html)[0];
    const placed = drawn.find((each) => each.name === "MercbotMenu").attrs;
    expect([menu.name, menu.opener, placed.location, placed.offset]).toEqual(["More for Morning news", ["menu", "false"], "bottom end", 4]);
  });

  it("opens at the pointer on a right-click, with the same items", async () => {
    const { drawn } = await row(ROUTINE, (setup) => setup.openAtPointer({ clientX: 10, clientY: 20 }));
    const opened = propsOf(drawn, "MercbotContextMenu");
    expect([opened.modelValue, opened.target, opened.items.map((item) => item.title)]).toEqual([true, [10, 20], ["Pause", "Open chat", "Edit", "Delete"]]);
  });
});

describe("Delete on a recurring task's row", () => {
  it("asks the one question, deleting nothing yet", async () => {
    const { drawn } = await row(ROUTINE, (setup) => setup.items().find((item) => item.title === "Delete").run());
    const question = propsOf(drawn, "MercbotConfirmDialog");
    expect([question.modelValue, question.title, question.text, question.confirmLabel, server.calls]).toEqual([
      true, "Delete “Morning news”?", "It stops for good. This can't be undone.", "Delete", []
    ]);
  });

  it("deletes once, however often Delete is confirmed before the answer", async () => {
    const answer = holdAnswers();
    const { drawn } = await row(ROUTINE);
    const confirm = pressOf(drawn, "MercbotConfirmDialog", "Delete “Morning news”?", "onConfirm");
    confirm();
    confirm();
    answer();
    await nextTurn();
    expect(server.calls).toEqual([["removeRoutine", "1"]]);
  });

  it("sends no switch while it's being deleted", async () => {
    const answer = holdAnswers();
    const { drawn } = await row(ROUTINE);
    pressOf(drawn, "MercbotConfirmDialog", "Delete “Morning news”?", "onConfirm")();
    pressOf(drawn, "MercbotSwitch", "Pause “Morning news”", "onUpdate:modelValue")(false);
    answer();
    await nextTurn();
    expect(server.calls).toEqual([["removeRoutine", "1"]]);
  });
});

describe("pausing on a recurring task's row", () => {
  it("says it's paused, with Undo, which resumes it", async () => {
    const { drawn, told } = await row(ROUTINE);
    await pressOf(drawn, "MercbotSwitch", "Pause “Morning news”", "onUpdate:modelValue")(false);
    expect(told.map(([message, action]) => [message, action?.label])).toEqual([["Paused “Morning news”", "Undo"]]);
    await told[0][1].handler();
    expect([server.calls, told[1]]).toEqual([[["switchRoutine", "1", false], ["switchRoutine", "1", true]], ["Resumed “Morning news”", undefined]]);
  });

  it("still tells its place it's resumed when Undo comes after the row has gone", async () => {
    const told = [];
    const page = mountedForKeys(MercbotRecurringTaskRow, ROW, {
      task: ROUTINE,
      onChanged: (task) => told.push(["changed", task.state]),
      onNotify: (message, action) => told.push([message, action])
    }, { MercbotMenu: { render: () => null } });
    await page.setup.toggle();
    const undo = told[1][1];
    // A filter hid the task it paused (Settings' Needs attention), so its row went.
    page.unmount();
    await undo.handler();
    expect(told.map(([said, action]) => [said, action?.label ?? action])).toEqual([
      ["changed", "paused"], ["Paused “Morning news”", "Undo"], ["changed", "running"], ["Resumed “Morning news”", undefined]
    ]);
  });

  it("says it's paused without Undo to someone who can't resume it", async () => {
    const { drawn, told } = await row({ ...ROUTINE, madeByYou: false, can: { ...ROUTINE.can, edit: false } });
    await pressOf(drawn, "MercbotSwitch", "Pause “Morning news”", "onUpdate:modelValue")(false);
    expect(told).toEqual([["Paused “Morning news”", undefined]]);
  });

  it("can't be resumed by someone else, its switch says who can", async () => {
    const { drawn } = await row({ ...ROUTINE, state: "paused", madeByYou: false, can: { pause: false, resume: false, edit: false, delete: true } });
    const tip = propsOf(drawn, "VTooltip");
    const press = propsOf(drawn, "MercbotSwitch");
    expect([tip.text, tip.disabled, press.disabled, press.label]).toEqual(["Only the person who set it up can resume it.", false, true, "Resume “Morning news”"]);
  });
});
