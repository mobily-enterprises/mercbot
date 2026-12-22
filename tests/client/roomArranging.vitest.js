import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { HOLD_MS } from "../../src/components/mercbot/messageGestures.js";
import { roomPickerSections, roomTileMenu } from "../../src/components/mercbot/roomPickerSections.js";
import { bareMount } from "./bareMount.js";

// Arranging rooms in Go to a room (amazing mode, design 3.4): favourites first, then the person's groups (Classic's
// sidebar sections), then the other rooms; a tile held on a touch screen, right-clicked or opened from its More has a
// menu of the sidebar's own commands (favourite, group, put away, read, mute).
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const { default: MercbotRoomPicker } = await import("../../src/components/mercbot/MercbotRoomPicker.vue");

const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const room = (id, title, extra = {}) => ({ id, title, lastActivityAt: `2026-12-${String(10 + Number(id) % 10).padStart(2, "0")}`, ...extra });
const shown = ({ sections }) => sections.map((section) => [section.title, section.places.map((place) => place.title)]);
const GROUPS = [{ id: "s1", name: "Family" }, { id: "s2", name: "Work" }];

// Rome and Chef's den are favourites (Chef's pinned first), Taxes in Work, Party in Family, Plans in no group; the
// everyone chat is pinned for everyone, Garden put away, Launch a public room the person isn't in.
const home = {
  me: "1",
  sections: GROUPS,
  chats: [
    room("11", "Everyone", { everyone: true, pinned: true }),
    room("12", "Rome", { pinned: true, pinPosition: 1, sectionId: "s1" }),
    room("13", "Taxes", { sectionId: "s2", unread: true }),
    room("14", "Party", { sectionId: "s1", muted: true }),
    room("15", "Plans"),
    room("16", "Garden", { hidden: true }),
    { id: "20", directBotId: "7", pinned: true, pinPosition: 0, lastActivityAt: "2026-12-19" }
  ],
  publicRooms: [room("17", "Launch")],
  bots: [{ id: "7", name: "Chef", color: "Blue", shape: "round" }],
  people: []
};
const placeIn = (built, title) => built.sections.flatMap((section) => section.places).find((place) => place.title === title);
const titlesAndCommands = (items) => items.map((item) => (item.divider ? "—" : `${item.title}: ${item.command.name}${item.command.args.sectionId !== undefined ? ` ${item.command.args.sectionId}` : ""}`));

describe("Go to a room's arrangement", () => {
  it("shows favourites first, in their pins' order, then each group in its order, then the other rooms", () => {
    expect(shown(roomPickerSections(home))).toEqual([
      ["Favourites", ["Chef", "Rome"]],
      ["Family", ["Party"]],
      ["Work", ["Taxes"]],
      ["Other rooms", ["Everyone", "Plans"]],
      ["Rooms you can drop into", ["Launch"]],
      ["Put away", ["Garden"]]
    ]);
  });

  it("calls the rooms Your rooms when the person has no groups", () => {
    expect(shown(roomPickerSections({ ...home, sections: [] })).slice(0, 2)).toEqual([["Favourites", ["Chef", "Rome"]], ["Your rooms", ["Everyone", "Plans", "Party", "Taxes"]]]);
  });
});

describe("a tile's menu", () => {
  const built = roomPickerSections(home);
  const menu = (title) => roomTileMenu(placeIn(built, title), { sections: GROUPS, me: "1" });

  it("arranges a room in a group: favourite, read, mute, the other groups, out of its own, a new group, put away", () => {
    expect(titlesAndCommands(menu("Party"))).toEqual([
      "Add to favourites: pin", "Mark as unread: markUnread", "Unmute: unmute", "—",
      "Move to Work: moveChat s2", "Take out of Family: moveChat null", "New group: createSection", "—",
      "Put away: hide"
    ]);
  });

  it("takes a favourite out of the favourites, and moves a room in no group into any", () => {
    expect([titlesAndCommands(menu("Rome")).slice(0, 2), titlesAndCommands(menu("Plans")).slice(4, 7)]).toEqual([
      ["Take out of favourites: unpin", "Mark as unread: markUnread"],
      ["Move to Family: moveChat s1", "Move to Work: moveChat s2", "New group: createSection"]
    ]);
  });

  it("offers a den only favourite, read and mute, the everyone chat no favourite, and nothing for a place not the person's in use", () => {
    expect([
      titlesAndCommands(menu("Chef")),
      titlesAndCommands(menu("Everyone"))[0],
      menu("Launch").length + menu("Garden").length
    ]).toEqual([["Take out of favourites: unpin", "Mark as unread: markUnread", "Mute: mute"], "Mark as unread: markUnread", 0]);
  });
});

describe("Go to a room's tiles", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { innerWidth: 390 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const mount = (emitted) => bareMount(MercbotRoomPicker, {
    modelValue: true,
    places: home,
    "onUpdate:modelValue": (value) => emitted.push(["open", value]),
    onPick: (id) => emitted.push(["pick", id]),
    onCommand: (command) => emitted.push(["command", command])
  }, [vuetify()]);
  const touch = (x, y, pointerType = "touch") => ({ clientX: x, clientY: y, pointerType, preventDefault() {} });

  it("opens a tile's menu when held, the tap that ends the hold going nowhere, and runs its command, the card staying open", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    const party = placeIn(setup.built, "Party");
    setup.pressStart(touch(100, 300), party);
    vi.advanceTimersByTime(HOLD_MS);
    setup.pressEnd();
    setup.pick(party);
    const opened = [setup.tileMenu.open, setup.tileMenu.target];
    setup.tileMenu.items.find((item) => item.title === "Put away").run();
    expect([opened, emitted]).toEqual([[true, [100, 300]], [["command", { name: "hide", args: { chatId: "14" } }]]]);
    unmount();
  });

  it("opens no menu for a touch that scrolls, one from the screen's edge, or a mouse held down; a tap then goes there", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    const party = placeIn(setup.built, "Party");
    setup.pressStart(touch(100, 300), party);
    setup.pressMove(touch(102, 330));
    vi.advanceTimersByTime(HOLD_MS);
    setup.pressEnd();
    setup.pressStart(touch(5, 300), party);
    vi.advanceTimersByTime(HOLD_MS);
    setup.pressStart(touch(100, 300, "mouse"), party);
    vi.advanceTimersByTime(HOLD_MS);
    setup.pressEnd();
    setup.pick(party);
    expect([setup.tileMenu.open, emitted]).toEqual([false, [["open", false], ["pick", "14"]]]);
    unmount();
  });

  it("opens a tile's menu on a right-click at the pointer, and not on a place with nothing to arrange", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    setup.rightClick(touch(5, 6, "mouse"), placeIn(setup.built, "Launch"));
    const before = setup.tileMenu.open;
    setup.rightClick(touch(40, 50, "mouse"), placeIn(setup.built, "Taxes"));
    expect([before, setup.tileMenu.open, setup.tileMenu.target, setup.tileMenu.items[1].title]).toEqual([false, true, [40, 50], "Mark as read"]);
    unmount();
  });
});

describe("Go to a room's More", () => {
  it("gives each tile with a menu a More the keyboard reaches, named for its place", async () => {
    const app = createSSRApp({ render: () => h(MercbotRoomPicker, { modelValue: true, places: home }) });
    app.use(vuetify());
    const html = await renderToString(app);
    expect([...html.matchAll(/<button type="button" class="mb-room-picker__more-for"[^>]*aria-label="([^"]+)"/gu)].map((match) => match[1])).toEqual([
      "More for Chef", "More for Rome", "More for Party", "More for Taxes", "More for Everyone", "More for Plans"
    ]);
  });
});
