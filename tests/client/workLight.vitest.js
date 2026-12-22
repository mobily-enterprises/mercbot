import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// The work light (amazing mode, plan item 25, design P20, J3, J4): while a bot works for the person, the room's screen
// slot shows it: a blueprint whose parts light up as the bot's to-do steps (update_todos) finish, amber where the turn
// failed with "try another way", a plain drawing while a bot works with no list, the computer's own live picture while
// it's awake. The room's door wears a progress ring, its peek offering Go there and Stop (Classic's stop). Work that
// ends while the person is elsewhere arrives as a call: "ready, have a look", or "got stuck".

// The computer's stream and picture, as the screen slot's own test stands them in: asleep unless the test says.
const computer = vi.hoisted(() => ({ state: "asleep" }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref: live } = await import("vue");
  return {
    computerKey: (chatId) => (chatId == null ? "" : String(chatId)),
    useComputerStream: () => ({ state: live(computer.state), link: live({ status: "connecting", attempt: 1 }), error: live(""), start: live(null), heard: live(true), learned() {}, reconnect: () => {} })
  };
});
vi.mock("../../src/components/mercbot/sharedScreen.js", async () => {
  const { ref: live } = await import("vue");
  const { useComputerStream } = await import("../../src/components/mercbot/computerApi.js");
  return { pageDocument: () => globalThis.document ?? null, useSharedScreen: () => ({ ...useComputerStream(), shownIn: live("") }) };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotVncScreen", props: { chatId: { type: String, default: "" }, awake: Boolean, small: Boolean }, render: () => null }) };
});

const {
  WORK_LIGHT_KEY, BLUEPRINT_SHOWN, partOf, latestList, stepsOf, failedTurn, lightOf, blueprintParts, ringArc, ringPeek,
  finishedLine, withFinished
} = await import("../../src/components/mercbot/workLight.js");
const { useWorkLight } = await import("../../src/components/mercbot/useWorkLight.js");
const { doorsFor } = await import("../../src/components/mercbot/doorRow.js");
const { amazingActs } = await import("../../src/components/mercbot/amazingActs.js");
const { default: MercbotScreenSlot } = await import("../../src/components/mercbot/MercbotScreenSlot.vue");
const { default: MercbotDoorRow } = await import("../../src/components/mercbot/MercbotDoorRow.vue");

const ME = "7";
const list = (id, items, extra = {}) => ({ id, kind: "todos", role: "bot", authorBotId: "b1", body: { items, ...extra } });
const item = (text, status) => ({ text, status });
const BUILD = [item("Orders table", "done"), item("Customers table", "done"), item("List screen", "doing"), item("Order form", "todo"), item("Due-soon logic", "todo"), item("Tests", "todo")];
const sorry = (id) => ({ id, kind: "text", role: "bot", authorBotId: "b1", body: { text: "Sorry, that didn't work. Ref A7K2.", ref: "A7K2" } });
const question = (id) => ({ id, kind: "choice", role: "bot", authorBotId: "b1", body: { question: "Should customers see their orders?" } });

beforeEach(() => {
  computer.state = "asleep";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the blueprint's parts", () => {
  it("draws each step as the part of an app it builds: a table, a screen, its logic or its tests", () => {
    expect(["Orders table", "Customers data", "List screen", "Order form", "Due-soon logic", "Tests", "Check it all works"].map(partOf))
      .toEqual(["table", "table", "screen", "screen", "logic", "tests", "tests"]);
  });

  it("lights each part by its step: done lit, the one doing half lit, the rest faint", () => {
    expect(stepsOf(list("4", BUILD)).map((step) => step.state)).toEqual(["done", "done", "doing", "todo", "todo", "todo"]);
  });

  it("turns the step under way amber when the turn failed", () => {
    const steps = stepsOf(list("4", BUILD), { failing: true });
    expect(steps.map((step) => step.state)).toEqual(["done", "done", "failed", "todo", "todo", "todo"]);
  });

  it("reads the newest to-do list of the bots working, and a list the person's Stop dropped as none", () => {
    const messages = [list("2", [item("Old", "done")], { stopped: true }), { id: "3", kind: "text" }, list("4", BUILD)];
    expect(latestList(messages, ["b1"])?.id).toBe("4");
    expect(latestList(messages, ["b9"])).toBe(null);
    expect(latestList([list("2", BUILD, { stopped: true })], ["b1"])).toBe(null);
  });

  it("says a turn failed only when its newest message is the failure, never for a question it stopped to ask", () => {
    expect(failedTurn([list("4", BUILD), sorry("5")])).toBe(true);
    expect(failedTurn([list("4", BUILD), question("5")])).toBe(false);
    expect(failedTurn([{ id: "error-1", kind: "error", ref: "B1" }])).toBe(true);
    expect(failedTurn([])).toBe(false);
  });

  it("lays its parts out inside the slot, at most eight, keeping the step under way in view", () => {
    const parts = blueprintParts(stepsOf(list("4", BUILD)));
    expect(parts.length).toBe(6);
    expect(parts.every((part) => part.x >= 0 && part.y >= 0 && part.x + part.w <= 140 && part.y + part.h <= 84)).toBe(true);
    const long = Array.from({ length: 12 }, (_, index) => item(`Step ${index}`, index < 10 ? "done" : index === 10 ? "doing" : "todo"));
    const shown = blueprintParts(stepsOf(list("4", long)));
    expect([shown.length, shown.some((part) => part.state === "doing")]).toEqual([BLUEPRINT_SHOWN, true]);
  });
});

describe("what the slot shows", () => {
  const work = (extra = {}) => ({ working: true, mine: true, bot: "Builder", status: "", messages: [], botIds: ["b1"], ended: false, ...extra });

  it("is the blueprint while a bot works through its list, with how far it got", () => {
    const light = lightOf(work({ messages: [list("4", BUILD)] }));
    expect([light.show, light.done, light.total, light.fraction]).toEqual(["blueprint", 2, 6, 2 / 6]);
  });

  it("is a plain drawing while a bot works without a list", () => {
    expect(lightOf(work({ status: "Reading the files" })).show).toBe("busy");
  });

  it("is the blueprint with its failing part amber once the turn failed, and nothing once work ended well", () => {
    const failed = lightOf(work({ working: false, ended: true, messages: [list("4", BUILD), sorry("5")] }));
    expect([failed.show, failed.failedStep]).toEqual(["failed", "List screen"]);
    expect(lightOf(work({ working: false, ended: true, messages: [list("4", BUILD.map((each) => ({ ...each, status: "done" })))] })).show).toBe("");
  });
});

describe("the door's progress ring", () => {
  it("is a still arc set by the steps done, a short one while nobody knows how far", () => {
    const whole = 2 * Math.PI * 11;
    expect(ringArc(0.5, 11)).toEqual({ dash: `${whole / 2} ${whole}`, known: true });
    expect(ringArc(null, 11)).toEqual({ dash: `${whole / 8} ${whole}`, known: false });
  });

  it("peeks with Go there first and Stop, saying the step it's on", () => {
    const light = lightOf({ working: true, mine: true, bot: "Builder", status: "", messages: [list("4", BUILD)], botIds: ["b1"], ended: false });
    expect(ringPeek(light, "Workshop")).toEqual({
      title: "Builder is working",
      line: "2 of 6 steps done: List screen.",
      actions: [{ id: "goto", label: "Go there", primary: true }, { id: "stop", label: "Stop", primary: false }]
    });
  });

  it("puts a room where a bot works for the person before mentions and unread, and says so in its name", () => {
    const chats = [
      { id: "1", title: "Mentioned", kind: "public", place: {}, people: [], bots: [], lastActivityAt: "2026-12-21T10:00:00Z" },
      { id: "2", title: "Workshop", kind: "public", place: {}, people: [], bots: [], lastActivityAt: "2026-12-20T10:00:00Z" }
    ];
    const marks = { 1: { chatId: "1", state: "new", mentions: 1, waitingCards: 0, unread: true, callable: true } };
    // The home's main bot known, as doors show only once it is (doorRow.js).
    const doors = doorsFor({ chats, marks: { 1: { ...marks[1], state: "dismissed" } }, me: ME, mainBotId: "9", working: { 2: true } });
    expect(doors.map((door) => [door.id, door.name])).toEqual([["2", "Workshop, working for you"], ["1", "Mentioned, 1 mention"]]);
  });

  it("stops that room's work the way Classic's Stop does, from its peek", () => {
    const stopped = [];
    const run = amazingActs({ currentChatId: () => "9", selectChat: () => {}, openOwnChat: () => {}, openRoomCard: () => {}, cards: {}, show: {}, memberCards: {}, askLeave: () => {}, open: { stop: (chatId) => stopped.push(chatId) } });
    run({ thing: "door", action: "stop", place: { chat: { id: "2" }, to: { id: "2", title: "Workshop" } } });
    expect(stopped).toEqual(["2"]);
  });
});

describe("work done while the person is elsewhere", () => {
  it("says it's ready, or where it got stuck, offering another way", () => {
    expect(finishedLine({ bot: "Builder", failedStep: "" })).toBe("Builder: ready, have a look!");
    expect(finishedLine({ bot: "Builder", failedStep: "Order form" })).toBe("Builder got stuck on Order form. Want me to try another way?");
  });

  it("joins the room calls, one a room, a room's own call (a card, a mention) first", () => {
    const waiting = [{ chatId: "1", line: "Anna asks", at: 5, state: "new", ring: true, callable: true }];
    const finished = [{ chatId: "1", line: "ready", at: 9 }, { chatId: "2", line: "ready", at: 7 }];
    expect(withFinished(waiting, finished).map((call) => [call.chatId, call.line])).toEqual([["2", "ready"], ["1", "Anna asks"]]);
  });

  /** The work light kept live, over a chat list and the chats' work as useChatWork keeps it. */
  function live() {
    const state = reactive({ open: "1", speakers: {}, mine: {}, messages: {}, chats: [
      { id: "1", title: "Mercbot", place: {}, bots: [] },
      { id: "2", title: "Workshop", kind: "public", place: {}, bots: [{ botId: "b1", name: "Builder" }] }
    ] });
    const asked = [];
    const unheard = new Set();
    const work = {
      speakersByChat: ref({}), stepsByChat: ref({}), workByChat: ref({}), worksFor: (chatId, userId) => Boolean(state.mine[chatId]) && userId === ME,
      endedUnheard: (chatId) => unheard.has(chatId)
    };
    let light = null;
    const mounted = bareMount({
      setup() {
        light = useWorkLight({
          on: () => true,
          work,
          chats: () => state.chats,
          me: () => ME,
          currentChatId: () => state.open,
          messagesByChat: () => state.messages,
          ask: (line) => asked.push(["ask", line])
        });
        return () => h("div");
      }
    });
    // A bot starting or stopping in a chat, as the "working" event moves useChatWork; or found stopped by a reconnect's
    // catch-up (`unheardEnd`), its end not heard while the stream was down.
    const working = async (chatId, on, { unheardEnd = false } = {}) => {
      if (unheardEnd) unheard.add(chatId);
      else unheard.delete(chatId);
      state.mine[chatId] = on;
      work.speakersByChat.value = { ...work.speakersByChat.value, [chatId]: on ? ["b1"] : [] };
      await nextTick();
    };
    return { state, asked, light: () => light, working, unmount: mounted.unmount };
  }

  it("calls the person back once work for them ends in a room they left, and the call goes once they're there", async () => {
    const { state, light, working, unmount } = live();
    await working("2", true);
    state.messages = { 2: [list("4", BUILD)] };
    await nextTick();
    const during = [light().of("2").show, light().calls.value.length, light().mine.value];
    await working("2", false);
    const call = light().calls.value.map((each) => [each.chatId, each.line]);
    state.open = "2";
    await nextTick();
    expect([during, call, light().calls.value]).toEqual([["blueprint", 0, { 2: true }], [["2", "Builder: ready, have a look!"]], []]);
    unmount();
  });

  // Item 17: work that ended while the page's stream was down, found by the reconnect's catch-up, calls without ringing.
  it("calls without ringing for work found ended by a reconnect's catch-up, and rings for work heard ending", async () => {
    const { light, working, unmount } = live();
    await working("2", true);
    await working("2", false, { unheardEnd: true });
    const caughtUp = light().calls.value.map((each) => [each.chatId, each.ring, each.arrived]);
    await working("2", true);
    await working("2", false);
    expect([caughtUp, light().calls.value.map((each) => [each.chatId, each.ring, each.arrived])])
      .toEqual([[["2", false, "load"]], [["2", true, "live"]]]);
    unmount();
  });

  it("never calls for work that ends in the room the person is in, which shows it there", async () => {
    const { state, light, working, unmount } = live();
    state.open = "2";
    await working("2", true);
    await working("2", false);
    expect(light().calls.value).toEqual([]);
    unmount();
  });

  it("names the bot in its call once the page knows its chat, though the work ended before it did (a chat the work made)", async () => {
    const { state, light, working, unmount } = live();
    // An app's button asked a bot: its chat with the person is made by the task, and the page hears of it a moment later.
    await working("3", true);
    await working("3", false);
    state.chats = [...state.chats, { id: "3", title: "", place: {}, bots: [{ botId: "b1", name: "Chef" }] }];
    await nextTick();
    expect(light().calls.value.map((each) => [each.chatId, each.line])).toEqual([["3", "Chef: ready, have a look!"]]);
    unmount();
  });

  it("offers another way from the amber blueprint, in the composer, and Leave it puts the amber away", async () => {
    const { state, asked, light, working, unmount } = live();
    state.open = "2";
    await working("2", true);
    state.messages = { 2: [list("4", BUILD), sorry("5")] };
    await working("2", false);
    const failed = light().of("2");
    light().tryAnotherWay("2");
    light().leave("2");
    expect([failed.show, failed.failedStep, asked, light().of("2").show])
      .toEqual(["failed", "List screen", [["ask", "Could you try another way for List screen?"]], ""]);
    unmount();
  });
});

/** `component` drawn on the server with `props`, the work light provided as the Amazing shell provides it. */
async function drawn(component, props, light) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.config.warnHandler = () => {};
  if (light) app.provide(WORK_LIGHT_KEY, light);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
const provided = (lights) => ({ on: true, of: (chatId) => lights[chatId] || lightOf({ working: false }), tryAnotherWay: () => {}, leave: () => {} });
const building = (extra = {}) => lightOf({ working: true, mine: true, bot: "Builder", status: "", messages: [list("4", BUILD)], botIds: ["b1"], ended: false, ...extra });

describe("drawn", () => {
  it("shows the blueprint in the room's slot, each part lit by its step", async () => {
    const html = await drawn(MercbotScreenSlot, { chatId: "2" }, provided({ 2: building() }));
    expect([...html.matchAll(/data-step="(\w+)"/gu)].map(([, state]) => state)).toEqual(["done", "done", "doing", "todo", "todo", "todo"]);
    expect(html).toContain('data-work="blueprint"');
    expect(html).toContain('aria-label="Blueprint: 2 of 6 steps done"');
  });

  it("shows the failing part amber with its two chips", async () => {
    const failed = lightOf({ working: false, ended: true, mine: true, bot: "Builder", messages: [list("4", BUILD), sorry("5")], botIds: ["b1"] });
    const html = await drawn(MercbotScreenSlot, { chatId: "2" }, provided({ 2: failed }));
    expect(html).toContain('data-step="failed"');
    expect([...html.matchAll(/class="mb-screen-slot__chip[^"]*"[^>]*>([^<]+)</gu)].map(([, label]) => label)).toEqual(["Try another way", "Leave it"]);
  });

  it("leaves the slot to the computer's live picture while it's awake", async () => {
    computer.state = "awake";
    const html = await drawn(MercbotScreenSlot, { chatId: "2" }, provided({ 2: building() }));
    expect(html).not.toContain("data-work=");
  });

  it("draws nothing of work where no shell provides it (Classic, a header drawn alone)", async () => {
    const html = await drawn(MercbotScreenSlot, { chatId: "2" });
    expect(html).not.toContain("mb-work");
  });

  it("puts a progress ring on the door of the room where a bot works for the person", async () => {
    const doors = [{ id: "2", title: "Workshop", name: "Workshop, working for you", scene: "neon", bot: null, mark: "", tint: 0, calling: false }];
    const html = await drawn(MercbotDoorRow, { doors }, provided({ 2: building() }));
    expect(html).toContain('aria-label="Builder is working in Workshop: 2 of 6 steps done. Go there or stop"');
    // The arc is the 2 of 6 steps done: a third of the ring's 11px circle.
    const whole = 2 * Math.PI * 11;
    expect(/class="mb-doors__ring-arc"[^>]*stroke-dasharray="([^"]*)"/u.exec(html)?.[1]).toBe(`${whole * (2 / 6)} ${whole}`);
    expect(await drawn(MercbotDoorRow, { doors }, provided({}))).not.toContain("mb-doors__ring");
  });
});
