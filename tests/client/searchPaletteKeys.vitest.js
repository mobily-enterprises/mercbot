import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The search palette's keys (MercbotSearchPalette.vue), with the focus in its field: the arrows move the active row and
// stop at the ends, Enter runs the active row and closes, Escape closes it and goes no further (so Settings or a dialog
// under it stays), and Tab is held in it. Before typing it lists the person's chats, newest first, then the commands.
// The routes are stand-ins that find nothing more.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { search: async () => ({}) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { archived: async () => ({ chats: [] }) } }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [] }) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { list: async () => ({ apps: [] }) } }));
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

const chat = (id, title, day) => ({ id, title, place: "rooms", people: [], bots: [], lastActivityAt: `2026-12-${day}T10:00:00.000Z` });
const CHATS = [chat("4", "Kitchen", "03"), chat("5", "Garden", "02"), chat("6", "Garage", "01")];
const COMMANDS = ["newBot", "newChat", "botAppCenter", "createApp", "help", "shortcuts", "account", "connectApps", "skills", "theme:system", "theme:light", "theme:dark"];

/** A key pressed in the field: what the palette did with the event (`kept`: its default, its way up). */
function press(setup, key) {
  const kept = [];
  setup.onKeydown({ key, preventDefault: () => kept.push("default"), stopPropagation: () => kept.push("propagation") });
  return kept;
}

/** The palette open over CHATS, `drive` pressing keys; what it ran and told its opener. */
async function palette(drive) {
  const ran = [];
  const told = [];
  await rendered(MercbotSearchPalette, { chats: CHATS, modelValue: true, onRun: (entry) => ran.push(entry.key), "onUpdate:modelValue": (value) => told.push(value) }, drive);
  return { ran, told };
}

describe("the search palette's keys", () => {
  it("lists the chats, newest first, then the commands", async () => {
    let keys = null;
    await palette((setup) => { keys = setup.entries.map((entry) => entry.key); });
    expect(keys).toEqual(["chat-4", "chat-5", "chat-6", ...COMMANDS]);
  });

  it("move the active row with the arrows, stopping at the first and the last", async () => {
    const actives = [];
    await palette((setup) => {
      for (const key of ["ArrowUp", ...Array(15).fill("ArrowDown"), "ArrowUp"]) {
        press(setup, key);
        actives.push(setup.active);
      }
    });
    expect(actives).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14, 13]);
  });

  it("keep an arrow from moving the field's cursor", async () => {
    let kept = null;
    await palette((setup) => { kept = [press(setup, "ArrowDown"), press(setup, "ArrowUp")]; });
    expect(kept).toEqual([["default"], ["default"]]);
  });

  it("run the active row with Enter, and close", async () => {
    const { ran, told } = await palette((setup) => {
      press(setup, "ArrowDown");
      press(setup, "Enter");
    });
    expect([ran, told]).toEqual([["chat-5"], [false]]);
  });

  it("close it with Escape, which goes no further", async () => {
    let kept = null;
    const { ran, told } = await palette((setup) => { kept = press(setup, "Escape"); });
    expect([kept, ran, told]).toEqual([["default", "propagation"], [], [false]]);
  });

  it("hold Tab in it, leaving it open on the same row", async () => {
    let seen = null;
    const { told } = await palette((setup) => {
      press(setup, "ArrowDown");
      seen = [press(setup, "Tab"), setup.active];
    });
    expect([seen, told]).toEqual([[["default"], 1], []]);
  });
});
