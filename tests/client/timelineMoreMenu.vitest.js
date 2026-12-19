import { markRaw } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { MORE_REACTIONS, QUICK_REACTIONS } from "../../src/components/mercbot/messageMenus.js";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A message's More in a chat's timeline (MercbotTimeline.vue): the timeline's one More menu, opened at the button pressed,
// as a screen reader and the keyboard meet it (docs/ui-style.md, "Menus"): a menu named More, as its button is, of menu
// items, with a menu's keys. React's popup is a row of emoji buttons, not a menu. Vuetify's menus are drawn in place,
// open; the app cards are stand-ins.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF] };
const at = { createdAt: "2026-11-22T10:00:00.000Z", authorUserId: null };
const SAID = { id: "1", kind: "text", role: "user", authorUserId: "1", authorBotId: null, body: { text: "Oak?" }, createdAt: at.createdAt };
const FAILED = { id: "2", kind: "error", role: "bot", authorBotId: "7", body: { text: "That didn't work. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2." }, ref: "A7K2", ...at };
const BUTTON = markRaw({ focus: () => {} });

beforeEach(() => setCurrentHome("rossi"));

/** The timeline with `message`'s `kind` menu open at its button: its HTML and what it drew. */
async function opened(message, kind = "more") {
  return renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [message] }, {
    drive: (setup) => { setup.actionMenu = { open: true, kind, target: BUTTON, message }; }
  });
}
/** The index, among the MercbotMenus drawn, of the one named More. */
const moreIndex = (drawn) => drawn.filter((each) => each.name === "MercbotMenu").findIndex((each) => each.setup.menu["aria-label"] === "More");

describe("a message's More", () => {
  it("is a menu named More of Copy, a menu item", async () => {
    const { html } = await opened(SAID);
    expect(menusIn(html).filter((menu) => menu.name === "More")).toEqual([{ name: "More", opener: null, items: [["menuitem", "Copy"]] }]);
  });

  it("is a menu named More of Copy and Copy reference on a reply that failed with a reference, each a menu item", async () => {
    const { html } = await opened(FAILED);
    expect(menusIn(html).filter((menu) => menu.name === "More")).toEqual([{ name: "More", opener: null, items: [["menuitem", "Copy"], ["menuitem", "Copy reference"]] }]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    const { drawn } = await opened(FAILED);
    expect(keysIn(drawn, 2, moreIndex(drawn))).toEqual(menuKeys(2));
  });
});

describe("a message's React", () => {
  it("is no menu: its popup is a row of reaction buttons, the right-click menu the timeline's only menu", async () => {
    const { html } = await opened(SAID, "react");
    expect([menusIn(html).map((menu) => menu.name), html.match(/aria-label="React with /gu).length]).toEqual([[undefined], QUICK_REACTIONS.length + MORE_REACTIONS.length]);
  });

  // A reaction is taken off by choosing it again (MercbotTimeline.vue toggledReaction), from More reactions as from the row.
  it("marks a reaction chosen from More reactions as yours, and choosing it again takes it off", async () => {
    const answer = { id: "3", kind: "text", role: "bot", authorBotId: "7", body: { text: "Booked.", reactions: { "user:1": "🔥" } }, ...at };
    const reacted = [];
    const { html, setup } = await renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [answer], onReact: (choice) => reacted.push(choice) }, {
      drive: (state) => { state.actionMenu = { open: true, kind: "react", target: BUTTON, message: answer }; }
    });
    const chosen = [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*aria-label="React with ([^"]+)"/gu)].filter(([, classes]) => classes.includes("mb-react__emoji--chosen")).map(([, , emoji]) => emoji);
    expect(chosen).toEqual(["🔥"]);
    setup.reactWith("🔥");
    setup.reactWith("👀");
    expect(reacted.map(({ message, emoji }) => [message.id, emoji])).toEqual([["3", null], ["3", "👀"]]);
  });
});
