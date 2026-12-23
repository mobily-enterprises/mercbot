import { nextTick, reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// The Room card (amazing mode, plan item 5): Chat details as one card for the chat open. What it offers follows the
// same rights Classic's details and chat menu follow (chatRights): its tabs for a room, its name renamed in place, its
// people and bots taken out by whom Classic lets, the person's own switches (Pin, Mute, Put away) and Mark read, then
// Copy ID, Leave, Put in the attic and Delete, the last three each through a confirm card; a den is its bot's card. Each
// action is the shell's existing command. The parts other screens own (files, computer, member card) are stand-ins, the
// dialog is drawn in place, and the routines' read (`routinesServer.answer`) never answers unless a test answers it.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const routinesServer = vi.hoisted(() => ({ asked: [], answer: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesIn: (chatId) => { routinesServer.asked.push(chatId); return routinesServer.answer(); } }
}));
beforeEach(() => {
  routinesServer.asked = [];
  routinesServer.answer = () => new Promise(() => {});
});
const stub = vi.hoisted(() => async (name) => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ name, inheritAttrs: false, props: { chat: { type: Object, default: null }, member: { type: Object, default: null } }, setup: () => () => h("div", { "data-stub": name }) }) };
});
vi.mock("../../src/components/files/FileBrowser.vue", () => stub("FileBrowser"));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => stub("MercbotChatComputers"));
vi.mock("../../src/components/mercbot/MercbotMemberCard.vue", () => stub("MercbotMemberCard"));

const { roomCardParts } = await import("../../src/components/mercbot/roomCard.js");
const { default: MercbotRoomCard } = await import("../../src/components/mercbot/MercbotRoomCard.vue");
const { default: MercbotMenuArt } = await import("../../src/components/mercbot/MercbotMenuArt.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const chatOf = (extra) => ({
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null,
  visiting: false, madeBy: "1", pinned: false, muted: false, hidden: false, unread: false, people: [ANNA, BEN], bots: [CHEF], ...extra
});
const KITCHEN = chatOf({});

/** What the card offers, by id: its tabs, its switches (", on"/", held"), Mark read's words and its foot. */
function offered(chat, who) {
  const parts = roomCardParts(chat, who);
  return {
    tabs: parts.tabs.map((entry) => entry.title),
    switches: parts.switches.map((entry) => `${entry.title}${entry.on ? ", on" : ""}${entry.held ? ", held" : ""}`),
    read: parts.read?.title ?? null,
    foot: parts.foot.map((entry) => entry.title),
    rename: parts.rename,
    joinInHeld: parts.joinInHeld
  };
}

describe("what the Room card offers", () => {
  it("offers its maker every tab, switch and action, archive and delete among them", () => {
    expect(offered(KITCHEN, { me: "1", manages: false })).toEqual({
      tabs: ["People", "Bots", "Files", "Computer", "Tasks"],
      switches: ["Pin", "Mute", "Put away"],
      read: "Mark unread",
      foot: ["Copy room ID", "Leave room", "Put in the attic", "Delete room"],
      rename: true,
      joinInHeld: false
    });
  });

  it("offers someone else in it its tabs and their own switches, but no rename, join-in, attic or delete", () => {
    const seen = offered(chatOf({ pinned: true, muted: true, unread: true }), { me: "2", manages: false });
    expect(seen).toEqual({
      tabs: ["People", "Bots", "Files", "Computer", "Tasks"],
      switches: ["Pin, on", "Mute, on", "Put away"],
      read: "Mark read",
      foot: ["Copy room ID", "Leave room"],
      rename: false,
      joinInHeld: true
    });
  });

  it("holds Pin on the everyone chat and offers no leaving, attic or delete there, even to its owners", () => {
    const seen = offered(chatOf({ everyone: true, pinned: true, madeBy: null }), { me: "2", manages: true });
    expect([seen.switches, seen.foot]).toEqual([["Pin, on, held", "Mute", "Put away"], ["Copy room ID"]]);
  });

  it("offers a public room someone only visits nothing of theirs: no switches, no Mark read, no Leave", () => {
    const seen = offered(chatOf({ visiting: true }), { me: "3", manages: false });
    expect([seen.switches, seen.read, seen.foot]).toEqual([[], null, ["Copy room ID"]]);
  });

  it("offers a room in the attic its way out of it and no Put away", () => {
    const seen = offered(chatOf({ archivedAt: "2026-12-01T00:00:00.000Z" }), { me: "1", manages: false });
    expect([seen.switches, seen.foot]).toEqual([["Pin", "Mute"], ["Copy room ID", "Leave room", "Take out of the attic", "Delete room"]]);
  });

  it("gives a den no tabs and no Put away, as Classic's chat menu has it", () => {
    const seen = offered(chatOf({ id: "12", title: null, directBotId: "7", madeBy: "2", people: [BEN] }), { me: "2", manages: false });
    expect([seen.tabs, seen.switches, seen.foot]).toEqual([[], ["Pin", "Mute"], ["Copy chat ID", "Delete chat"]]);
  });
});

/** The card for `chat`, open, as `me`: what it drew, its own state and each thing it told the shell. */
async function card(chat, { me = "1", manages = false, tab = "people", drive } = {}) {
  const told = [];
  const rendered = await renderedWithPresses(MercbotRoomCard, {
    open: true, chat, me, manages, tab, homeName: "Rossi family", teamBots: [{ id: "7", name: "Chef" }],
    onCommand: (command) => told.push(command), onClose: () => told.push("close"), onFailure: () => {}
  }, { drive });
  return { ...rendered, told };
}
const labels = (html) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);

describe("the Room card", () => {
  it("shows its maker the room's name with Rename, its tabs, and Take out beside everyone else", async () => {
    const { html, text } = await card(KITCHEN);
    expect(text).toContain("People Bots Files Computer Tasks");
    expect(labels(html).filter((label) => /^(Rename|Take )/u.test(label))).toEqual(["Rename room", "Take Ben Rossi out of this room"]);
  });

  it("shows someone else in it no Rename and no Take out", async () => {
    const { html } = await card(KITCHEN, { me: "2" });
    expect(labels(html).filter((label) => /^(Rename|Take )/u.test(label))).toEqual([]);
  });

  it("is a den's bot's card for a den, with no room tabs", async () => {
    const { drawn, text } = await card(chatOf({ id: "12", title: null, directBotId: "7", madeBy: "1", people: [ANNA] }));
    const memberCard = drawn.find((each) => each.name === "MercbotMemberCard");
    expect([memberCard?.props.member, text.includes("People Bots")]).toEqual([{ kind: "bot", bot: { id: "7", name: "Chef" } }, false]);
  });

  it("opens a member tapped in the room as their card inside it, with a way back", async () => {
    const { drawn, text } = await card(KITCHEN, { drive: (setup) => { setup.opened = "person:2"; } });
    const memberCard = drawn.find((each) => each.name === "MercbotMemberCard");
    expect([memberCard?.props.member.person.name, memberCard?.props.chat, text.includes("Back to Kitchen reno")]).toEqual(["Ben Rossi", null, true]);
  });

  it("pins, mutes and puts away as the shell's pin, mute and hide commands", async () => {
    const { drawn, told } = await card(KITCHEN);
    for (const label of ["Pin", "Mute", "Put away"]) pressOf(drawn, "MercbotSwitch", label, "onUpdate:modelValue")(true);
    expect(told).toEqual([
      { name: "pin", args: { chatId: "9" } }, { name: "mute", args: { chatId: "9" } }, { name: "hide", args: { chatId: "9" } }
    ]);
  });

  it("unpins, unmutes and shows again what's on, and marks an unread room read", async () => {
    const { drawn, setup, told } = await card(chatOf({ pinned: true, muted: true, hidden: true, unread: true }));
    for (const label of ["Pin", "Mute", "Put away"]) pressOf(drawn, "MercbotSwitch", label, "onUpdate:modelValue")(false);
    setup.run(setup.parts.read);
    expect(told.map((command) => command.name)).toEqual(["unpin", "unmute", "show", "markRead"]);
  });

  it("switches its bots' join-in as setJoinIn", async () => {
    const { drawn, told } = await card(KITCHEN, { drive: (setup) => { setup.tab = "bots"; } });
    pressOf(drawn, "MercbotSwitch", "Bots join in when useful", "onUpdate:modelValue")(true);
    expect(told).toEqual([{ name: "setJoinIn", args: { chatId: "9", on: true } }]);
  });

  it("copies the room's ID at once, as copyId", async () => {
    const { setup, told } = await card(KITCHEN);
    setup.act(setup.parts.foot.find((entry) => entry.id === "copy"));
    expect(told).toEqual([{ name: "copyId", args: { chatId: "9" } }]);
  });

  it("asks before putting it in the attic, then archives it and stays open", async () => {
    const { drawn, setup, told } = await card(KITCHEN);
    setup.act(setup.parts.foot.find((entry) => entry.id === "archive"));
    expect([setup.asking, told]).toEqual(["archive", []]);
    pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    expect(told).toEqual([{ name: "archiveChat", args: { chatId: "9" } }]);
  });

  it.each([
    ["deleting", "remove", "deleteChat"],
    ["leaving", "leave", "leaveChat"]
  ])("asks before %s, then sends it and puts the card away", async (_doing, id, name) => {
    const { drawn, setup, told } = await card(KITCHEN);
    setup.act(setup.parts.foot.find((entry) => entry.id === id));
    const asked = [...told];
    pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    expect([asked, told]).toEqual([[], [{ name, args: { chatId: "9" } }, "close"]]);
  });

  it("asks before taking someone out of the room, naming them, then sends removePerson and stays open", async () => {
    const { drawn, told } = await card(chatOf({ kind: "private" }), { drive: (setup) => setup.takeOut(BEN) });
    const confirm = drawn.find((each) => each.name === "MercbotConfirmDialog");
    expect(told).toEqual([]);
    expect([confirm.props.title, confirm.props.confirmLabel]).toEqual(["Take Ben Rossi out of “Kitchen reno”?", "Take out"]);
    pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    expect(told).toEqual([{ name: "removePerson", args: { chatId: "9", userId: "2" } }]);
  });

  it("renames in place as renameChat", async () => {
    const { setup, told } = await card(KITCHEN);
    setup.startRename();
    setup.titleDraft = "Rome 2027";
    setup.commitRename();
    expect(told).toEqual([{ name: "renameChat", args: { chatId: "9", title: "Rome 2027" } }]);
  });
});

describe("the Room card as other chats open", () => {
  it("puts itself away when another chat opens", async () => {
    const props = reactive({ open: true, chat: KITCHEN, me: "1", closed: 0 });
    const { unmount } = bareMountChild(MercbotRoomCard, () => ({ open: props.open, chat: props.chat, me: props.me, onClose: () => { props.closed += 1; } }));
    const before = props.closed;
    props.chat = chatOf({ id: "10", title: "Garden" });
    await nextTick();
    expect([before, props.closed]).toEqual([0, 1]);
    unmount();
  });
});

// Tasks: the room's routines, read when the Tasks tab first shows for the room, never before.
describe("the Room card's Tasks tab", () => {
  it("reads the room's routines once, when Tasks first shows, and none while People shows", async () => {
    const props = reactive({ chat: KITCHEN });
    const { state, unmount } = bareMountChild(MercbotRoomCard, () => ({ open: true, chat: props.chat, me: "1", onFailure: () => {} }));
    const onPeople = [...routinesServer.asked];
    state().tab = "tasks";
    await nextTick();
    state().tab = "people";
    await nextTick();
    state().tab = "tasks";
    await nextTick();
    expect([onPeople, routinesServer.asked]).toEqual([[], ["9"]]);
    unmount();
  });

  it("says the routines didn't load, with Try again", async () => {
    routinesServer.answer = async () => { throw new Error("offline"); };
    const { html } = await card(KITCHEN, { tab: "tasks", drive: (setup) => vi.waitFor(() => expect(setup.routines).toBe("failed")) });
    expect(wordsIn(html, /class="v-alert\b/u)).toEqual(["Recurring tasks didn't load. Try again"]);
  });

  it("reads the routines again from Try again", async () => {
    routinesServer.answer = async () => { throw new Error("offline"); };
    const { drawn } = await card(KITCHEN, { tab: "tasks", drive: (setup) => vi.waitFor(() => expect(setup.routines).toBe("failed")) });
    pressOf(drawn, "VBtn", "Try again")();
    expect(routinesServer.asked).toEqual(["9", "9"]);
  });

  it("says no routines run in the room, naming the bot that leads it as the one to ask", async () => {
    routinesServer.answer = async () => ({ routines: [] });
    const { html } = await card(chatOf({ leaderBotId: "7" }), { tab: "tasks", drive: (setup) => vi.waitFor(() => expect(setup.routines).toEqual([])) });
    expect(wordsIn(html, /class="mb-room-card__note"/u)).toContain(
      "No routines run in this room. Ask Chef to do something on a schedule: it runs this room's routines."
    );
  });
});

describe("the menu's This room tile", () => {
  it("has a drawing of its own: the room's name sign", async () => {
    const { html } = await renderedWithPresses(MercbotMenuArt, { kind: "thisroom" });
    expect([html.includes("mb-menu-art--thisroom"), (html.match(/<(rect|circle|path)\b/gu) || []).length]).toEqual([true, 5]);
  });
});
