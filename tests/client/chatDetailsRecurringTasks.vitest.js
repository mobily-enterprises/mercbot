import { afterEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { mountedForKeys } from "./keyPresses.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// A chat's recurring tasks in its details (D-132): each the shared row, so pausing one there offers Undo (D-237), as
// Settings → Recurring tasks does; and under them a link to every recurring task in Settings, showing this chat's only,
// which the details panel passes to the shell as its openSettings command, with the pause's snackbar. The chat's
// routines are a stand-in noting each change; the parts other screens own render nothing.
const WEEKLY_SHOP = vi.hoisted(() => ({ id: "r1", name: "Weekly shop", schedule: "Mondays at 9:00", enabled: true, failures: 0, botId: "7", madeBy: "2", canResume: true }));
const server = vi.hoisted(() => ({ calls: [], routines: [WEEKLY_SHOP] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesIn: async () => ({ routines: server.routines }),
    switchRoutine: async (id, enabled) => {
      server.calls.push(["switchRoutine", id, enabled]);
      return { routine: { id, name: "Weekly shop", enabled } };
    }
  }
}));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));
const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");
const { default: MercbotDetailsPanel } = await import("../../src/components/mercbot/MercbotDetailsPanel.vue");
const DETAILS = new URL("../../src/components/mercbot/MercbotChatDetails.vue", import.meta.url);

const KITCHEN = {
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, archivedAt: null, visiting: false, madeBy: "2",
  people: [{ userId: "2", name: "Ben Rossi" }], bots: [{ chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false }]
};

afterEach(() => {
  Object.assign(server, { calls: [], routines: [WEEKLY_SHOP] });
  shellPreferences.detailsTab = "details";
});

describe("a chat's recurring tasks in its details", () => {
  it("says a routine its maker paused is paused, with Undo, which resumes it", async () => {
    const told = [];
    const { drawn } = await renderedWithPresses(MercbotChatDetails, {
      chat: KITCHEN, me: "2", onNotify: (message, action) => told.push([message, action])
    }, { drive: () => nextTurn() });
    await pressOf(drawn, "MercbotSwitch", "Pause “Weekly shop”", "onUpdate:modelValue")(false);
    const offered = told.map(([message, action]) => [message, action?.label]);
    await told[0][1].handler();
    expect([offered, server.calls]).toEqual([
      [["Paused “Weekly shop”", "Undo"]],
      [["switchRoutine", "r1", false], ["switchRoutine", "r1", true]]
    ]);
  });

  it("says a routine paused after five failed runs in a row why it's paused, as Settings does", async () => {
    server.routines = [{ ...WEEKLY_SHOP, enabled: false, failures: 5 }];
    const { html } = await renderedWithPresses(MercbotChatDetails, { chat: KITCHEN, me: "2" }, { drive: () => nextTurn() });
    expect(wordsIn(html, /class="mb-tasks__why"/u)).toEqual(["Paused after 5 failed runs in a row"]);
  });

  it("says a routine waiting with no bot what to do, as Settings does", async () => {
    server.routines = [{ ...WEEKLY_SHOP, botId: null, chatTitle: "Kitchen reno", waitingForBot: true, canResume: false }];
    const { html } = await renderedWithPresses(MercbotChatDetails, { chat: KITCHEN, me: "2" }, { drive: () => nextTurn() });
    expect(wordsIn(html, /class="mb-tasks__why"/u)).toEqual(["Waiting for a bot to join Kitchen reno: add one there and it takes this over"]);
  });

  it("opens Settings → Recurring tasks showing this chat's, from the link under them", async () => {
    const asked = [];
    const details = mountedForKeys(MercbotChatDetails, DETAILS, { chat: KITCHEN, me: "2", onOpenSettings: (entry) => asked.push(entry) });
    await nextTurn();
    details.click("See all, with what they cost");
    details.unmount();
    expect(asked).toEqual([{ section: "recurring-tasks", chat: "9" }]);
  });
});

describe("the details panel, for a chat's recurring tasks", () => {
  /** The panel with a chat's details: what it drew and each thing it told the shell. */
  async function panel() {
    const told = [];
    const { drawn } = await renderedWithPresses(MercbotDetailsPanel, {
      width: 360, chat: KITCHEN, me: "2",
      onCommand: (command) => told.push(["command", command]), onNotify: (message, action) => told.push(["notify", message, action])
    });
    return { drawn, told };
  }

  it("asks the shell to open Settings as the details asked, with the chat", async () => {
    const { drawn, told } = await panel();
    pressOf(drawn, "MercbotChatDetails", undefined, "onOpenSettings")({ section: "recurring-tasks", chat: "9" });
    expect(told).toEqual([["command", { name: "openSettings", args: { section: "recurring-tasks", chat: "9" } }]]);
  });

  it("gives the shell a pause's words and its Undo", async () => {
    const { drawn, told } = await panel();
    const undo = { label: "Undo", handler: () => {} };
    pressOf(drawn, "MercbotChatDetails", undefined, "onNotify")("Paused “Weekly shop”", undo);
    expect(told).toEqual([["notify", "Paused “Weekly shop”", undo]]);
  });
});
