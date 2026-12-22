import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import { bareMountChild } from "./bareMount.js";
import {
  PEEK_RECENT_MS, TAPPABLE_KINDS, peekHost, peekOf, peekPlacement, primaryActionOf, scrollMovesThing, tappableName
} from "../../src/components/mercbot/tappables.js";
import MercbotTappable from "../../src/components/mercbot/MercbotTappable.vue";
import MercbotPeek from "../../src/components/mercbot/MercbotPeek.vue";

// Tapping things is the main way to act in amazing mode (P4, P6): each thing is defined once (its name, peek and
// actions), the first tap shows a peek naming it and its actions, the second acts.
const render = async (component, props, slot) => (await renderToString(createSSRApp({ render: () => h(component, props, slot) })))
  .replace(/ data-v-[0-9a-f]+/gu, "");
const ROOM = { chat: { id: "4", title: "Garden plans" }, title: "Garden plans", guideName: "Mercbot" };
const ALL = { addPeople: true, addBots: true };
const NONE = { addPeople: false, addBots: false };

describe("the things you can tap", () => {
  it("are each defined once, with a name, a peek and at least one action", () => {
    const place = { ...ROOM, member: { name: "Penny" }, app: { title: "Recipes" } };
    expect([TAPPABLE_KINDS, TAPPABLE_KINDS.filter((kind) => !peekOf(kind, place, ALL).title || !peekOf(kind, place, ALL).line || !primaryActionOf(kind, place, ALL))])
      .toEqual([["mercbot", "door", "remote", "screen", "cabinet", "clock", "board", "lamp", "sign", "plus", "figure", "bubble"], []]);
  });

  it("name what each is for, as a screen reader reads it", () => {
    const place = { ...ROOM, member: { name: "Penny" }, app: { title: "Recipes" } };
    expect(TAPPABLE_KINDS.map((kind) => tappableName(kind, place))).toEqual([
      "Mercbot: you, your homes and what you can do here", "Door: back to Mercbot", "The computer's remote", "Computer: watch it work, or take over",
      "Filing cabinet: this room's files", "Clock: this room's recurring tasks", "Notice board: what's pinned here",
      "Lamp: mute this room", "Garden plans: the room's card", "Invite someone", "Penny", "Recipes"
    ]);
  });

  it("has a door going back to Mercbot, or to the room it leads to", () => {
    expect([primaryActionOf("door", ROOM, ALL), primaryActionOf("door", { ...ROOM, to: { id: "9", title: "Kitchen" } }, ALL), tappableName("door", { ...ROOM, to: { id: "9", title: "Kitchen" } })])
      .toEqual(["own", "goto", "Door to Kitchen"]);
  });

  // What it offers off, starting and on is smallComputerPower.vitest.js's (plan item 12).
  it("peeks a computer that's on with Make big first, then Turn off and Take over, from the screen and the remote alike", () => {
    const actions = (kind) => peekOf(kind, { ...ROOM, computer: "on" }, ALL).actions.map((action) => [action.id, action.label, Boolean(action.primary)]);
    expect([actions("screen"), actions("remote")]).toEqual([
      [["watch", "Make big", true], ["turnoff", "Turn off", false], ["takeover", "Take over", false]],
      [["watch", "Make big", true], ["turnoff", "Turn off", false], ["takeover", "Take over", false]]
    ]);
  });

  it("has a lamp that mutes a room that isn't muted, and unmutes one that is", () => {
    const muted = { ...ROOM, chat: { ...ROOM.chat, muted: true } };
    expect([peekOf("lamp", ROOM, ALL).actions.map((action) => action.id), peekOf("lamp", muted, ALL).actions.map((action) => action.id), tappableName("lamp", muted)])
      .toEqual([["mute"], ["unmute"], "Lamp: this room is muted"]);
  });

  it("offers the \"+\" only to someone who may invite", () => {
    expect([peekOf("plus", ROOM, ALL).actions.map((action) => action.id), peekOf("plus", ROOM, NONE).actions, primaryActionOf("plus", ROOM, NONE)])
      .toEqual([["invite"], [], null]);
  });

  it("calls each room thing's action by the id the menu uses for it", () => {
    expect(["mercbot", "cabinet", "clock", "board", "sign"].map((kind) => primaryActionOf(kind, ROOM, ALL)))
      .toEqual(["menu", "files", "tasks", "pinned", "thisroom"]);
  });

  it("peeks with the title, a line and the actions, the primary one first", () => {
    const peek = peekOf("figure", { ...ROOM, member: { name: "Penny", bot: { id: "2" } } }, ALL);
    expect([peek.title, peek.actions[0]].map((entry) => entry.label || entry)).toEqual(["Penny", "Card"]);
  });
});

describe("tapping a thing", () => {
  const clocked = () => {
    let now = 1_000;
    return { host: peekHost(() => now), pass: (ms) => { now += ms; } };
  };

  it("peeks first, then acts on the second tap", () => {
    const { host } = clocked();
    expect([host.tap("door"), host.open, host.tap("door"), host.open]).toEqual(["peek", "door", "act", null]);
  });

  it("acts at once on a thing peeked at in the last 10 seconds, and peeks again after that", () => {
    const { host, pass } = clocked();
    host.tap("clock");
    host.close();
    pass(PEEK_RECENT_MS - 1);
    const soon = host.tap("clock");
    pass(PEEK_RECENT_MS + 1);
    expect([soon, host.tap("clock")]).toEqual(["act", "peek"]);
  });

  it("peeks at another thing in place of the one open", () => {
    const { host } = clocked();
    host.tap("door");
    expect([host.tap("lamp"), host.open]).toEqual(["peek", "lamp"]);
  });
});

describe("a peek and the page scrolling", () => {
  it("closes for a scroll that moves its thing (the page, or a box holding it), never another box's (the chat under a room)", () => {
    const thing = { id: "thing" };
    const scene = { contains: (node) => node === thing };
    const chat = { contains: () => false };
    const page = { nodeType: 9, contains: () => true };
    expect([scrollMovesThing(scene, thing), scrollMovesThing(page, thing), scrollMovesThing(chat, thing)]).toEqual([true, true, false]);
  });
});

describe("a peek's place", () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 240, height: 120 };

  it("hangs under the thing, its tail at the thing's middle", () => {
    expect(peekPlacement({ left: 400, top: 100, width: 60, height: 60 }, viewport, size)).toEqual({ left: 310, top: 168, below: true, tail: 120 });
  });

  it("rises above a thing near the bottom, and stays on the screen at its edges", () => {
    expect(peekPlacement({ left: 960, top: 700, width: 40, height: 60 }, viewport, size)).toEqual({ left: 752, top: 572, below: false, tail: 224 });
  });
});

describe("a tappable thing", () => {
  it("is a real button named from the registry, with its drawing in it", async () => {
    const html = await render(MercbotTappable, { kind: "cabinet", place: ROOM, rights: ALL }, () => h("svg", { class: "drawing" }));
    expect([/<button[^>]*type="button"/u.test(html), html.includes('aria-label="Filing cabinet: this room&#39;s files"'), html.includes('class="drawing"'), html.includes("mb-tappable--glint")])
      .toEqual([true, true, true, false]);
  });

  it("glints when asked to", async () => {
    expect((await render(MercbotTappable, { kind: "clock", place: ROOM, glint: true })).includes("mb-tappable--glint")).toBe(true);
  });

  it("opens its peek on the first tap and acts with its primary action on the second", () => {
    const acted = [];
    const mounted = bareMountChild(MercbotTappable, () => ({ kind: "cabinet", place: ROOM, rights: ALL, onAct: (event) => acted.push(event) }));
    mounted.state().tap();
    const opened = mounted.state().open;
    mounted.state().tap();
    expect([opened, mounted.state().open, acted]).toEqual([true, false, [{ thing: "cabinet", action: "files", place: ROOM }]]);
    mounted.unmount();
  });

  it("acts with the action picked in its peek", () => {
    const acted = [];
    const mounted = bareMountChild(MercbotTappable, () => ({ kind: "screen", place: ROOM, rights: ALL, onAct: (event) => acted.push(event.action) }));
    mounted.state().tap();
    mounted.state().act("takeover");
    expect([acted, mounted.state().open]).toEqual([["takeover"], false]);
    mounted.unmount();
  });

  it("gives the keyboard back to itself before its peek's action opens anything, so what opens returns it there", () => {
    const happened = [];
    const mounted = bareMountChild(MercbotTappable, () => ({ kind: "cabinet", place: ROOM, rights: ALL, onAct: () => happened.push("act") }));
    // Its button, as the page draws it (a bare mount draws none).
    mounted.state().button = { focus: () => happened.push("focus") };
    mounted.state().tap();
    mounted.state().act("files");
    expect(happened).toEqual(["focus", "act"]);
    mounted.unmount();
  });
});

describe("a peek", () => {
  it("names the thing, says its line and offers its actions, the primary one first", async () => {
    const html = await render(MercbotPeek, { peek: peekOf("screen", { ...ROOM, computer: "on" }, ALL), anchor: {} });
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/gu)].map((match) => match[1].trim());
    expect([html.includes('role="dialog"'), html.includes(">Computer<"), buttons]).toEqual([true, true, ["Make big", "Turn off", "Take over"]]);
  });
});

// Every tap target is at least 44 px each way at every size (plan ground rules: the phone's bottom stack), the peek's
// actions too: read from the peek's own styles, as the page lays them out.
describe("a peek's actions", () => {
  it("are at least 44 px tall and wide, to tap", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../src/components/mercbot/MercbotPeek.vue", import.meta.url), "utf8");
    const rule = source.match(/\.mb-peek__action \{([^}]*)\}/u)[1];
    const px = (name) => Number(rule.match(new RegExp(`${name}:\\s*(\\d+)px`, "u"))?.[1] || 0);
    expect([px("min-height") >= 44, px("min-width") >= 44]).toEqual([true, true]);
  });
});
