import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { bareMount } from "./bareMount.js";
import { mountedForKeys } from "./keyPresses.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { rendered, textOf } from "./ssrRendered.js";

// Chat details (plan 4.4) as things change while it's open: a bot falls asleep on the details' own once-a-minute clock
// (D-174), on a moved clock; renaming the chat sends its new name, trimmed, or none when emptied, nothing when it's
// unchanged, and nothing once Escape put it back, each key pressed as the browser sends it; and a routine's switch and
// Delete change its row as the server answers, a refusal told to the shell and the row kept. The chat's routines are a stand-in (`calls` notes each change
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

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const KITCHEN = {
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, archivedAt: null, visiting: false, madeBy: "2",
  people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [CHEF], botsJoinIn: false
};
const WEEKLY = { id: "r1", name: "Weekly shop", schedule: "Mondays at 9:00", enabled: true, botId: "7", canResume: true };
const BINS = { id: "r2", name: "Bins", schedule: "Thursdays at 19:00", enabled: true, botId: "7", canResume: true };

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

/** Each routine row's words, once the details have read the routines and `drive` has done what the person would. */
async function routineRows(drive) {
  const failures = [];
  const { html } = await rendered(MercbotChatDetails, { chat: KITCHEN, me: "2", onFailure: (error) => failures.push(error) }, async (setup) => {
    await nextTurn();
    await drive(setup);
  });
  const rows = [...html.matchAll(/<li class="mb-chat-details__routine">[\s\S]*?<span class="mb-chat-details__routine-text">([\s\S]*?)<\/span><\/span>/gu)];
  return { failures, rows: rows.map(([, row]) => textOf(row)) };
}

describe("a routine's switch and Delete in Chat details", () => {
  it("pauses the routine its switch is turned off for, as the switch is turned", async () => {
    const shown = await renderedWithPresses(MercbotChatDetails, { chat: KITCHEN, me: "2" }, { drive: () => nextTurn() });
    await shown.drawn.find((each) => each.name === "MercbotSwitch" && each.props.label === "Pause Weekly shop").given["onUpdate:modelValue"](false);
    expect(server.calls).toEqual([["switchRoutine", "r1", false]]);
  });

  it("says Paused on the routine's row once the server has paused it", async () => {
    const { rows } = await routineRows((setup) => setup.switchRoutine(setup.routines[0]));
    expect(rows).toEqual(["Weekly shop Paused · Chef", "Bins Thursdays at 19:00 · Chef"]);
  });

  it("asks before deleting a routine, and deletes it once agreed", async () => {
    const shown = await renderedWithPresses(MercbotChatDetails, { chat: KITCHEN, me: "2" }, { drive: () => nextTurn() });
    shown.drawn.find((each) => each.name === "MercbotIconButton" && each.props.label === "Delete Weekly shop").given.onClick();
    const asked = [shown.setup.deletingRoutine?.name, [...server.calls]];
    await shown.drawn.find((each) => each.name === "MercbotConfirmDialog" && each.props.text === "It stops for good, in this chat and everywhere.").given.onConfirm();
    expect([asked, server.calls, shown.setup.deletingRoutine]).toEqual([["Weekly shop", []], [["removeRoutine", "r1"]], null]);
  });

  it("takes a deleted routine's row away, leaving the others", async () => {
    const { rows } = await routineRows(async (setup) => {
      setup.deletingRoutine = setup.routines[0];
      await setup.deleteRoutine();
    });
    expect(rows).toEqual(["Bins Thursdays at 19:00 · Chef"]);
  });

  it("tells the shell a switch that was refused, and leaves the row as it was", async () => {
    server.refuse = Object.assign(new Error("Only the person who made this routine can resume it."), { status: 403 });
    const { rows, failures } = await routineRows((setup) => setup.switchRoutine(setup.routines[0]));
    expect([failures, rows]).toEqual([[server.refuse], ["Weekly shop Mondays at 9:00 · Chef", "Bins Thursdays at 19:00 · Chef"]]);
  });

  it("tells the shell a Delete that was refused, and keeps the row", async () => {
    server.refuse = Object.assign(new Error("Only people in this chat can do that."), { status: 403 });
    const { rows, failures } = await routineRows(async (setup) => {
      setup.deletingRoutine = setup.routines[0];
      await setup.deleteRoutine();
    });
    expect([failures, rows]).toEqual([[server.refuse], ["Weekly shop Mondays at 9:00 · Chef", "Bins Thursdays at 19:00 · Chef"]]);
  });
});
