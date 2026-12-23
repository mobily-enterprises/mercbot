import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Amazing mode's menu (D-322): big tiles, each with a drawing of what it does, and Go to a room's card, the rooms as
// small pictures of their places with their names.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const { default: MercbotMenuArt } = await import("../../src/components/mercbot/MercbotMenuArt.vue");
const { default: MercbotRoomPicker } = await import("../../src/components/mercbot/MercbotRoomPicker.vue");

async function rendered(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}

// Every tile's kind the menu tests draw.
const MENU_KINDS = ["rooms", "room", "connect", "settings", "classic", "own", "invite", "leave", "mute", "unmute", "invitations", "find", "search", "setup"];

/** A tile's drawing as its shapes, one line each: the same lines are the same picture. */
async function shapesOf(kind) {
  const html = await rendered(MercbotMenuArt, { kind });
  return { html, shapes: (html.match(/<(?:rect|circle|path|ellipse)\b[^>]*>/gu) || []).join("\n") };
}

/**
 * How each of `kinds` is drawn: "face" (Mercbot's own), "drawing" (shapes of its own, drawn for no other tile) or what
 * is wrong with it ("empty", or "same as <kind>" for another tile's picture).
 */
async function drawings(kinds) {
  const all = new Map();
  for (const kind of MENU_KINDS) all.set(kind, await shapesOf(kind));
  return kinds.map((kind) => {
    const { html, shapes } = all.get(kind);
    if (html.includes("mb-face")) return `${kind}: face`;
    if (shapes.split("\n").filter(Boolean).length < 2) return `${kind}: empty`;
    const twin = MENU_KINDS.find((other) => other !== kind && all.get(other).shapes === shapes);
    return `${kind}: ${twin ? `same as ${twin}` : "drawing"}`;
  });
}

describe("amazing mode's menu", () => {
  it("draws a picture for every tile, Mercbot's own face for going back to it", async () => {
    const drawn = await drawings(["rooms", "room", "connect", "settings", "classic", "own", "invite", "leave"]);
    expect(drawn).toEqual(["rooms: drawing", "room: drawing", "connect: drawing", "settings: drawing", "classic: drawing", "own: face", "invite: drawing", "leave: drawing"]);
  });

  it("offers the rooms as places to pick, each the picture of its place and its name, under Mercbot's line", async () => {
    const html = await rendered(MercbotRoomPicker, { modelValue: true, places: { chats: [{ id: "4", title: "Building software", lastActivityAt: "2026-12-21" }, { id: "5", title: "Kitchen renovation", lastActivityAt: "2026-12-20" }] } });
    const rooms = [...html.matchAll(/<button[^>]*mb-room-picker__room[^>]*>.*?mb-room-picker__name">([^<]*)</gsu)].map((match) => match[1]);
    expect([rooms, (html.match(/class="mb-scene-thumb"/gu) || []).length]).toEqual([["Building software", "Kitchen renovation"], 2]);
  });

  it("says there are no other rooms yet, and how to get one", async () => {
    const html = await rendered(MercbotRoomPicker, { modelValue: true, places: {} });
    expect(html).toContain("No other rooms yet. Ask me to start one!");
  });
});

// Tapping Mercbot opens the one menu (plan item 6): its tiles are the drawn things' own actions (tappables.js) and the
// menu's few of its own, at most six where the person is, the rest under Everything else….
const { MENU_TILES_MAX, TAP_HINTS, placeMenu, tapHintDue } = await import("../../src/components/mercbot/amazingMenu.js");
const { default: MercbotAmazingMenu } = await import("../../src/components/mercbot/MercbotAmazingMenu.vue");

const KITCHEN = { id: "2", kind: "public", title: "Kitchen", madeBy: "7", directBotId: null, directPerson: null, people: [], bots: [], muted: false, visiting: false, everyone: false };
const ALL_RIGHTS = { addPeople: true, addBots: true };
const ids = (menu) => [menu.tiles.map((tile) => tile.id), menu.more.map((tile) => tile.id)];

describe("amazing mode's menu, as tapping Mercbot opens it", () => {
  it("holds at most six tiles in every place, the rest under Everything else…", () => {
    const places = [
      placeMenu({ place: "own" }),
      placeMenu({ place: "room", chat: KITCHEN, title: "Kitchen", rights: ALL_RIGHTS, canLeave: true }),
      placeMenu({ place: "den", chat: { ...KITCHEN, directBotId: "8" }, cardOf: "Penny" }),
      placeMenu({ place: "quiet", chat: { ...KITCHEN, directPerson: { userId: "3", name: "Anna" } }, cardOf: "Anna" })
    ];
    expect([MENU_TILES_MAX, places.map((menu) => menu.tiles.length <= MENU_TILES_MAX && menu.tiles.length + menu.more.length > 0)]).toEqual([6, [true, true, true, true]]);
  });

  it("makes a room's tiles of its things' actions: the door back, the \"+\", the sign's card, the cabinet and the computer", () => {
    const menu = placeMenu({ place: "room", chat: KITCHEN, title: "Kitchen", guideName: "Mercbot", rights: ALL_RIGHTS, canLeave: true });
    expect([menu.tiles.map((tile) => `${tile.id}:${tile.thing}:${tile.title}`), menu.more.map((tile) => tile.id)]).toEqual([
      ["own:door:Back to Mercbot", "invite:plus:Invite someone", "thisroom:sign:This room", "files:cabinet:Files", "watch:screen:Computer", "leave::Leave this room"],
      ["rooms", "tasks", "pinned", "mute", "find", "settings", "search"]
    ]);
  });

  it("offers Unmute in a muted room, and no Invite or Leave to someone who may do neither", () => {
    const menu = placeMenu({ place: "room", chat: { ...KITCHEN, muted: true }, title: "Kitchen", rights: {}, canLeave: false });
    expect(ids(menu)[0].concat(ids(menu)[1])).toEqual(["own", "thisroom", "files", "watch", "rooms", "tasks", "pinned", "unmute", "find", "settings", "search"]);
  });

  it("offers Mercbot's chat's tiles there: rooms, connect, settings, find", () => {
    expect(ids(placeMenu({ place: "own" }))).toEqual([["rooms", "room", "connect", "settings", "find", "search"], []]);
  });

  it("offers Add apps and bots in Mercbot's chat to whoever runs the home, where the setup cards are on, as the setup act", () => {
    const menu = placeMenu({ place: "own", setup: true });
    expect([ids(menu), menu.tiles.find((tile) => tile.id === "setup")?.title]).toEqual([
      [["rooms", "room", "connect", "setup", "settings", "find"], ["search"]], "Add apps and bots"
    ]);
  });

  it("names a den's and a quiet corner's card after its bot or person", () => {
    const den = placeMenu({ place: "den", chat: { ...KITCHEN, directBotId: "8" }, cardOf: "Penny" });
    const quiet = placeMenu({ place: "quiet", chat: { ...KITCHEN, directPerson: { userId: "3", name: "Anna" } }, cardOf: "Anna" });
    expect([den.tiles.map((tile) => tile.title), quiet.tiles.map((tile) => tile.title)]).toEqual([
      ["Back to Mercbot", "Penny's card", "Another room", "Mute", "Find in this chat", "Settings"],
      ["Back to Mercbot", "Anna's card", "Mute", "Another room", "Find in this chat", "Settings"]
    ]);
  });

  it("draws a picture for each new tile", async () => {
    const drawn = await drawings(["mute", "unmute", "invitations", "find", "search", "setup"]);
    expect(drawn).toEqual(["mute: drawing", "unmute: drawing", "invitations: drawing", "find: drawing", "search: drawing", "setup: drawing"]);
  });

  it("shows its tiles and Everything else…, and the rest once Everything else… is pressed", async () => {
    const menu = placeMenu({ place: "room", chat: KITCHEN, title: "Kitchen", rights: ALL_RIGHTS, canLeave: true });
    const names = (html) => [...html.matchAll(/mb-amazing-menu__name">([^<]*)</gu)].map((match) => match[1]);
    const closed = await rendered(MercbotAmazingMenu, { menu });
    const { renderedWithPresses } = await import("./ssrPresses.js");
    const opened = await renderedWithPresses(MercbotAmazingMenu, { menu }, { drive: (setup) => { setup.expanded = true; } });
    expect([names(closed), closed.includes("Everything else…"), names(opened.html).slice(6)]).toEqual([
      ["Back to Mercbot", "Invite someone", "This room", "Files", "Computer", "Leave this room"], true,
      ["Another room", "Recurring tasks", "Notice board", "Mute", "Find in this chat", "Settings", "Find anything"]
    ]);
  });

  it("shows the \"tap me\" bubble on Mercbot's first three appearances on a device, then never", () => {
    expect([TAP_HINTS, [0, 1, 2, 3, 4].map(tapHintDue)]).toEqual([3, [true, true, true, false, false]]);
  });
});

describe("Mercbot's \"tap me\"", () => {
  it("is said on his first three appearances in his chat on a device, counted there, and not a fourth time", async () => {
    const { bareMount } = await import("./bareMount.js");
    const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
    const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    shellPreferences.mercbotTapHints = 0;
    const said = [];
    for (let visit = 0; visit < 4; visit += 1) {
      const { setup, unmount } = bareMount(MercbotAmazingHeader, { bot: { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" } });
      said.push(setup.hint);
      unmount();
    }
    vi.unstubAllGlobals();
    expect([said, shellPreferences.mercbotTapHints]).toEqual([
      ["Tap me whenever you need something", "Tap me whenever you need something", "Tap me whenever you need something", ""], 3
    ]);
  });
});
