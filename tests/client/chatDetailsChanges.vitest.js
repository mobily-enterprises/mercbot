import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { bareMount } from "./bareMount.js";
import { mountedForKeys } from "./keyPresses.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { textOf } from "./ssrRendered.js";

// Chat details (plan 4.4) as things change while it's open: a bot falls asleep on the details' own once-a-minute clock
// (D-174), on a moved clock; renaming the chat sends its new name, trimmed, or none when emptied, nothing when it's
// unchanged, and nothing once Escape put it back, each key pressed as the browser sends it; and a routine's switch and
// Delete on its shared row change its row as the server answers, a refusal told to the shell and the row kept. The
// chat's routines are a stand-in (`calls` notes each change
// asked, `refuse` a refusal to give); the parts other screens own render nothing.
const server = vi.hoisted(() => ({ listed: [], calls: [], refuse: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesIn: async () => ({ routines: server.listed }),
    switchRoutine: async (id, enabled) => {
      server.calls.push(["switchRoutine", id, enabled]);
      if (server.refuse) throw server.refuse;
      return { routine: { ...server.listed.find((routine) => routine.id === id), enabled } };
    },
    removeRoutine: async (id) => {
      server.calls.push(["removeRoutine", id]);
      if (server.refuse) throw server.refuse;
      return { deleted: id };
    }
  }
}));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));

const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const KITCHEN = {
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, archivedAt: null, visiting: false, madeBy: "2",
  people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [CHEF], botsJoinIn: false
};
const WEEKLY = { id: "r1", name: "Weekly shop", schedule: "Mondays at 9:00", enabled: true, botId: "7", canResume: true, canDelete: true };
const BINS = { id: "r2", name: "Bins", schedule: "Thursdays at 19:00", enabled: true, botId: "7", canResume: true, canDelete: true };

beforeEach(() => {
  shellPreferences.detailsTab = "details";
  Object.assign(server, { listed: [WEEKLY, BINS], calls: [], refuse: null });
});
afterEach(() => vi.useRealTimers());

describe("a bot falling asleep while Chat details is open", () => {
  const T = Date.parse("2026-12-12T10:00:00.000Z");
  // Chef's latest reply to a person, 29 minutes before the details open: it listens for 30 minutes after it.
  const REPLY = { id: "50", role: "bot", authorBotId: "7", createdAt: new Date(T - 29 * 60000).toISOString(), body: { text: "Done.", answers: 1 } };

  it("marks the bot asleep on the details' next minute once its time awake is over", async () => {
    vi.useFakeTimers({ now: T });
    const details = bareMount(MercbotChatDetails, { chat: KITCHEN, me: "2", messages: [REPLY] });
    const opened = [...details.setup.asleep];
    await vi.advanceTimersByTimeAsync(59999);
    const before = [...details.setup.asleep];
    await vi.advanceTimersByTimeAsync(1);
    const after = [...details.setup.asleep];
    details.unmount();
    expect([opened, before, after]).toEqual([[], [], ["7"]]);
  });

  it("stops its clock when it closes", () => {
    vi.useFakeTimers({ now: T });
    const details = bareMount(MercbotChatDetails, { chat: KITCHEN, me: "2", messages: [REPLY] });
    const open = vi.getTimerCount();
    details.unmount();
    expect([open, vi.getTimerCount()]).toEqual([1, 0]);
  });
});

/** Chat details with its title being renamed to `draft`: what it sent, and its own refs and functions. */
function renaming(draft, chat = KITCHEN) {
  const commands = [];
  const details = bareMount(MercbotChatDetails, { chat, me: "2", onCommand: (entry) => commands.push(entry) });
  details.setup.startRename();
  details.setup.titleDraft = draft;
  return { commands, setup: details.setup, unmount: details.unmount };
}

describe("renaming a chat from Chat details", () => {
  it("sends the new name, trimmed", () => {
    const { commands, setup, unmount } = renaming(" Garden ");
    setup.commitRename();
    unmount();
    expect([commands, setup.renaming]).toEqual([[{ name: "renameChat", args: { chatId: "9", title: "Garden" } }], false]);
  });

  it("sends no title when the name is emptied, so the chat is named by who's in it", () => {
    const { commands, setup, unmount } = renaming("   ");
    setup.commitRename();
    unmount();
    expect(commands).toEqual([{ name: "renameChat", args: { chatId: "9", title: null } }]);
  });

  it("sends nothing when the name is unchanged", () => {
    const { commands, setup, unmount } = renaming(" Kitchen reno ");
    setup.commitRename();
    unmount();
    expect([commands, setup.renaming]).toEqual([[], false]);
  });

  it("sends nothing for a chat with no title left empty", () => {
    const { commands, setup, unmount } = renaming("", { ...KITCHEN, title: null });
    setup.commitRename();
    unmount();
    expect(commands).toEqual([]);
  });
});

// The keys pressed in the name's field, as the browser sends them to the page's own template (keyPresses.js): the room's
// Rename button opens the field, and its name is typed in it.
const DETAILS = new URL("../../src/components/mercbot/MercbotChatDetails.vue", import.meta.url);
function renamingByKeys(draft) {
  const commands = [];
  const details = mountedForKeys(MercbotChatDetails, DETAILS, { chat: KITCHEN, me: "2", onCommand: (entry) => commands.push(entry) });
  details.click("Rename room");
  details.setup.titleDraft = draft;
  return { commands, details };
}

describe("the keys in a chat's name field in Chat details", () => {
  it("Enter sends the new name, and the field closes", async () => {
    const { commands, details } = renamingByKeys(" Garden ");
    await Vue.nextTick();
    const prevented = details.press("Chat name", "Enter");
    await Vue.nextTick();
    const open = details.shown("Chat name");
    details.unmount();
    expect([commands, prevented, open]).toEqual([[{ name: "renameChat", args: { chatId: "9", title: "Garden" } }], true, false]);
  });

  it("leaving the field after Enter sends the new name once", async () => {
    const { commands, details } = renamingByKeys(" Garden ");
    await Vue.nextTick();
    details.press("Chat name", "Enter");
    details.leave("Chat name");
    details.unmount();
    expect(commands).toEqual([{ name: "renameChat", args: { chatId: "9", title: "Garden" } }]);
  });

  it("Escape puts the name back and closes the field, sending nothing", async () => {
    const { commands, details } = renamingByKeys("Garden");
    await Vue.nextTick();
    const prevented = details.press("Chat name", "Escape");
    await Vue.nextTick();
    const open = details.shown("Chat name");
    details.unmount();
    expect([commands, prevented, open]).toEqual([[], true, false]);
  });

  it("leaving the field after Escape sends nothing", async () => {
    const { commands, details } = renamingByKeys("Garden");
    await Vue.nextTick();
    details.press("Chat name", "Escape");
    details.leave("Chat name");
    details.unmount();
    expect(commands).toEqual([]);
  });

  it("any other key neither sends the name nor puts it back: the field stays open for typing", async () => {
    const { commands, details } = renamingByKeys("Garden");
    await Vue.nextTick();
    const prevented = details.press("Chat name", "a");
    await Vue.nextTick();
    const open = details.shown("Chat name");
    details.unmount();
    expect([commands, prevented, open, details.setup.renaming]).toEqual([[], false, true, true]);
  });

  it("leaving the field sends the new name", async () => {
    const { commands, details } = renamingByKeys(" Garden ");
    await Vue.nextTick();
    details.leave("Chat name");
    details.unmount();
    expect(commands).toEqual([{ name: "renameChat", args: { chatId: "9", title: "Garden" } }]);
  });
});

/**
 * Chat details once it has read the routines, each the shared row (MercbotRecurringTaskRow.vue), noting the failures it
 * tells the shell. `rows()` are the words each routine's row shows now: drawn again as the details give it, with its
 * routine as the details hold it now, as the page draws it once they change.
 */
async function routineRows() {
  const failures = [];
  const shown = await renderedWithPresses(MercbotChatDetails, { chat: KITCHEN, me: "2", onFailure: (error) => failures.push(error) }, { drive: () => nextTurn() });
  const rowOf = (name) => shown.drawn.find((each) => each.name === "MercbotRecurringTaskRow" && each.props.task.name === name);
  const rows = () => Promise.all(shown.setup.routines.map(async (task) => {
    const { html } = await renderedWithPresses(MercbotRecurringTaskRow, { ...rowOf(task.name).props, task });
    return textOf(/^([\s\S]*?)<span class="mb-tasks__side"/u.exec(html)?.[1] ?? "");
  }));
  return { ...shown, failures, rowOf, rows };
}

describe("a routine's switch and Delete in Chat details", () => {
  it("pauses the routine its switch is turned off for, as the switch is turned", async () => {
    const { drawn } = await routineRows();
    await pressOf(drawn, "MercbotSwitch", "Pause “Weekly shop”", "onUpdate:modelValue")(false);
    expect(server.calls).toEqual([["switchRoutine", "r1", false]]);
  });

  it("says Paused on the routine's row once the server has paused it", async () => {
    const { drawn, rows } = await routineRows();
    await pressOf(drawn, "MercbotSwitch", "Pause “Weekly shop”", "onUpdate:modelValue")(false);
    expect(await rows()).toEqual(["Weekly shop Routine Paused Chef Mondays at 9:00", "Bins Routine Chef Thursdays at 19:00"]);
  });

  it("asks before deleting a routine, and deletes it once agreed", async () => {
    const { drawn, rowOf } = await routineRows();
    const row = rowOf("Weekly shop");
    row.setup.items().find((item) => item.title === "Delete").run();
    const asked = [row.setup.deleting, [...server.calls]];
    await pressOf(drawn, "MercbotConfirmDialog", "Delete “Weekly shop”?", "onConfirm")();
    expect([asked, server.calls, row.setup.deleting]).toEqual([[true, []], [["removeRoutine", "r1"]], false]);
  });

  it("takes a deleted routine's row away, leaving the others", async () => {
    const { rowOf, rows } = await routineRows();
    await rowOf("Weekly shop").setup.remove();
    expect(await rows()).toEqual(["Bins Routine Chef Thursdays at 19:00"]);
  });

  it("tells the shell a switch that was refused, and leaves the row as it was", async () => {
    server.refuse = Object.assign(new Error("Only the person who made this routine can resume it."), { status: 403 });
    const { drawn, failures, rows } = await routineRows();
    await pressOf(drawn, "MercbotSwitch", "Pause “Weekly shop”", "onUpdate:modelValue")(false);
    expect([failures, await rows()]).toEqual([[server.refuse], ["Weekly shop Routine Chef Mondays at 9:00", "Bins Routine Chef Thursdays at 19:00"]]);
  });

  it("tells the shell a Delete that was refused, and keeps the row", async () => {
    server.refuse = Object.assign(new Error("Only people in this chat can do that."), { status: 403 });
    const { rowOf, failures, rows } = await routineRows();
    await rowOf("Weekly shop").setup.remove();
    expect([failures, await rows()]).toEqual([[server.refuse], ["Weekly shop Routine Chef Mondays at 9:00", "Bins Routine Chef Thursdays at 19:00"]]);
  });
});
