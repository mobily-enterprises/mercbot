import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_NATIVE_SOURCE, configureNativeSource } from "@jskit-ai/uploads-runtime/client";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// The message box's + (MercbotChatPanel.vue) as a screen reader and the keyboard meet it (docs/ui-style.md, "Menus"):
// its opener says it opens a menu, the menu is named by it, each of its rows is a menu item, and the keys are a menu's.
// Inside a phone app with a camera and a scanner (JSKIT's uploads.nativeSource, a stand-in here), in a chat with one bot,
// it holds every row but Discuss. The panel's parts with screens of their own are stand-ins; Vuetify's menu is drawn in
// place, open.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const CHAT = {
  id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null,
  visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF]
};
const PROPS = { chat: CHAT, draft: "", messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };

/** The panel inside a phone app with a camera and a scanner: its HTML and what it drew. */
function panel() {
  configureNativeSource({ available: true, sources: ["camera", "scan", "files"], pick: async () => [] });
  return renderedWithPresses(MercbotChatPanel, PROPS);
}

afterEach(() => configureNativeSource(NO_NATIVE_SOURCE));

describe("the message box's +", () => {
  it("opens a menu named Add files and more, each of its rows a menu item", async () => {
    expect(menusIn((await panel()).html)).toEqual([{
      name: "Add files and more",
      opener: ["menu", "false"],
      items: [["menuitem", "Attach files"], ["menuitem", "Take a photo"], ["menuitem", "Scan a document"], ["menuitem", "Add from files…"], ["menuitem", "Teach Chef a task"]]
    }]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await panel()).drawn, 5)).toEqual(menuKeys(5));
  });
});
