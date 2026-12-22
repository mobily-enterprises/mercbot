import { effectScope, nextTick, reactive, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { interrupt, rememberRect, takeRect } from "../../src/components/mercbot/morph.js";
import { arrive, arrivedIds, stepInRect, watchArrivals } from "../../src/components/mercbot/arrivals.js";
import { firstSwitch, inviterOf, noteWelcome, noteWelcomeChat, readWelcomes, takeWelcomeChatMade, welcomeWords } from "../../src/components/mercbot/amazingWelcome.js";
import { useArrivalWelcomes } from "../../src/components/mercbot/useArrivalWelcomes.js";
import MercbotStartRoomDoor from "../../src/components/mercbot/MercbotStartRoomDoor.vue";
import MercbotWelcomeCard from "../../src/components/mercbot/MercbotWelcomeCard.vue";

// Arrivals in amazing mode (plan item 13, P21): what is new while the page watches arrives into its place (a new room's
// door, someone stepping into a room, a new app's bubble), travelling from where it came from when that's known, else
// stepping in from just below, fading in; what's there as a list first draws is simply there. And the people arriving:
// the welcome when a device first switches to Amazing!, the welcome of someone arriving by invitation (naming who
// invited them when only one person could have), and the setup cards for a new home's owner, each once per device; an
// empty door row shows one Start a room door. The client tests have no DOM: an element here is a stand-in with a box on
// the page and an animate() that records what it plays; the page's storage a map.

vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

/** A stand-in element laid out at `box`. */
function elementAt(box) {
  const element = {
    box,
    style: {},
    played: [],
    offsetWidth: box.width,
    getBoundingClientRect: () => element.box,
    animate(frames, timing) {
      const animation = { frames, timing, addEventListener: () => {}, finish() {} };
      element.played.push(animation);
      return animation;
    }
  };
  return element;
}
/** A page's storage, as a map. */
function memoryStorage() {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) };
}

let storage;
beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal("window", { localStorage: storage, matchMedia: () => ({ matches: false }) });
  setCurrentHome("bakery");
});
afterEach(() => {
  interrupt();
  vi.unstubAllGlobals();
});

describe("what arrives", () => {
  it("is what's new in a list, never what a list first draws", () => {
    expect(arrivedIds(null, ["1", "2"])).toEqual([]);
    expect(arrivedIds(["1", "2"], ["3", "1", "2", "4"])).toEqual(["3", "4"]);
    expect(arrivedIds(["1", "2"], ["2"])).toEqual([]);
  });

  it("steps in from just below its place, a little smaller, fading in, when where it came from isn't known", () => {
    const element = elementAt({ left: 100, top: 100, width: 50, height: 50 });
    expect(stepInRect(element.box)).toEqual({ left: 110, top: 125, width: 30, height: 30 });
    arrive(element);
    const [move] = element.played;
    expect(move.timing.duration).toBe(200);
    expect(move.frames[0]).toMatchObject({ opacity: 0 });
    expect(move.frames.at(-1)).toMatchObject({ transform: "translate(0px, 0px) scale(1)", opacity: 1 });
  });

  it("travels from where it came from when that was noted, as a change of place", () => {
    const element = elementAt({ left: 300, top: 0, width: 64, height: 72 });
    arrive(element, { left: 0, top: 0, width: 64, height: 72 });
    expect(element.played[0].timing.duration).toBe(560);
    expect(element.played[0].frames[0]).toMatchObject({ transform: "translate(-300px, 0px) scale(1)", opacity: 0 });
  });

  it("plays once each new thing is drawn, from its noted place, and starts again when the list is another's", async () => {
    const elements = { a: elementAt({ left: 0, top: 0, width: 40, height: 40 }), b: elementAt({ left: 50, top: 0, width: 40, height: 40 }),
      c: elementAt({ left: 100, top: 0, width: 40, height: 40 }) };
    const list = ref(null);
    const room = ref("launch");
    const scope = effectScope();
    scope.run(() => watchArrivals({ ids: () => list.value, elementOf: (id) => elements[id], keyOf: (id) => `figure:${id}`, scope: () => room.value }));

    list.value = ["a"];
    await nextTick();
    expect(elements.a.played).toEqual([]);

    rememberRect("figure:b", elementAt({ left: 50, top: 200, width: 40, height: 40 }));
    list.value = ["a", "b"];
    await nextTick();
    expect([elements.a.played.length, elements.b.played.length]).toEqual([0, 1]);
    expect(elements.b.played[0].frames[0].transform).toBe("translate(0px, 200px) scale(1)");

    room.value = "kitchen";
    list.value = ["c"];
    await nextTick();
    expect(elements.c.played).toEqual([]);
    scope.stop();
  });
});

describe("the welcomes' words", () => {
  const people = [
    { id: "1", name: "Sara Rossi", role: "owner" },
    { id: "2", name: "Anna Bianchi", role: "member" },
    { id: "3", name: "Tom", role: "member" }
  ];

  it("name who invited the person only when one person alone could have", () => {
    expect(inviterOf(people, "2")).toBe("Sara Rossi");
    expect(inviterOf([...people, { id: "4", name: "Ben", role: "admin" }], "2")).toBe("");
    expect(inviterOf(people, "1")).toBe("");
  });

  it("welcome someone arriving in the home, by their first name, with who invited them", () => {
    expect(welcomeWords({ kind: "arrived", guideName: "Pip", homeName: "Sara's Bakery", myName: "Anna Bianchi", inviter: "Sara Rossi" })).toEqual({
      kind: "arrived",
      title: "Welcome to Sara's Bakery, Anna!",
      lines: ["Sara invited you.", "I'm Pip, this home's helper. Tap me whenever you need something."],
      offer: ""
    });
    expect(welcomeWords({ kind: "arrived", homeName: "Sara's Bakery" }).lines).toEqual(["I'm Mercbot, this home's helper. Tap me whenever you need something."]);
  });

  it("offer the getting-to-know chat on a device's first switch to Amazing!", () => {
    const words = welcomeWords({ kind: "switched", myName: "Anna Bianchi" });
    expect([words.title, words.offer]).toEqual(["Hi Anna, welcome to Amazing!", "Let's start over: get to know me."]);
    expect(firstSwitch("classic", "amazing", { switched: false })).toBe(true);
    expect([firstSwitch("", "amazing", { switched: false }), firstSwitch("classic", "amazing", { switched: true }), firstSwitch("amazing", "classic", { switched: false })])
      .toEqual([false, false, false]);
  });

  it("count Mercbot's chat as made on this page when the home's welcome made it for someone new to the home, once", () => {
    // Invited to the home alone, a person's first visit gets their chat with him from the welcome (POST /chats/welcome),
    // before the shell opens: it starts them at "intro-greet" (onboarding.js), and the shell takes it as made here.
    noteWelcomeChat({ id: 7, onboardingStep: "intro-greet" }, storage);
    expect([takeWelcomeChatMade(storage), takeWelcomeChatMade(storage)]).toEqual([true, false]);
    // The home's first person's own welcome, or a chat they already had, isn't an arrival.
    noteWelcomeChat({ id: 8, onboardingStep: "amazing-start" }, storage);
    expect(takeWelcomeChatMade(storage)).toBe(false);
    noteWelcomeChat({ id: 9, onboardingStep: null }, storage);
    expect(takeWelcomeChatMade(storage)).toBe(false);
  });

  it("are each said once on this device", () => {
    noteWelcome({ switched: true });
    noteWelcome({ arrived: "bakery" });
    expect(readWelcomes()).toEqual({ switched: true, arrived: { bakery: true }, setup: {} });
  });
});

describe("the welcomes, as the home opens", () => {
  /** The shell's part of it, in a home where `me` is `role`, with the shell's cards. */
  function shellWith({ role = "member", mode = "amazing", bots = [{ isMain: true }], step = null, ownOpen = true } = {}) {
    const state = reactive({ mode, made: false, people: null, step });
    const cards = reactive({ welcome: null, setup: false });
    const scope = effectScope();
    scope.run(() => useArrivalWelcomes({
      chats: ref([{ id: "9" }]),
      amazing: ref(true),
      mode: () => state.mode,
      ownChatOpen: () => ownOpen,
      ownChat: () => ({ id: "9", onboardingStep: state.step }),
      madeOwnChat: { get value() { return state.made; } },
      team: { bots: ref(bots), people: { get value() { return state.people; } } },
      me: ref("2"),
      manages: ref(role !== "member"),
      guideName: () => "Mercbot",
      homeName: () => "Sara's Bakery",
      cards
    }));
    return { state, cards, stop: () => scope.stop(), people: [{ id: "1", name: "Sara", role: "owner" }, { id: "2", name: "Anna", role }] };
  }

  it("welcome someone arriving by invitation as their chat with Mercbot is made, once", async () => {
    const shell = shellWith();
    shell.state.people = shell.people;
    shell.state.made = true;
    await nextTick();
    expect(shell.cards.welcome?.title).toBe("Welcome to Sara's Bakery, Anna!");
    expect(shell.cards.welcome?.lines[0]).toBe("Sara invited you.");
    shell.stop();

    const again = shellWith();
    again.state.people = again.people;
    again.state.made = true;
    await nextTick();
    expect(again.cards.welcome).toBe(null);
    again.stop();
  });

  it("don't welcome the home's owner as arriving", async () => {
    const shell = shellWith({ role: "owner", bots: [{ isMain: true }, { isMain: false }] });
    shell.state.people = shell.people;
    shell.state.made = true;
    await nextTick();
    expect(shell.cards.welcome).toBe(null);
    shell.stop();
  });

  it("offer the getting-to-know welcome when this device switches from Classic", async () => {
    const shell = shellWith({ mode: "classic" });
    shell.state.mode = "amazing";
    await nextTick();
    expect(shell.cards.welcome?.offer).toBe("Let's start over: get to know me.");
    shell.stop();
  });

  it("bring the setup cards to a new home's owner in Mercbot's chat once he's done getting to know them", async () => {
    const shell = shellWith({ role: "owner", step: "getting-to-know" });
    await nextTick();
    expect(shell.cards.setup).toBe(false);
    shell.state.step = null;
    await nextTick();
    expect(shell.cards.setup).toBe(true);
    shell.stop();
  });
});

describe("a new room's door", () => {
  it("comes out of Mercbot: where he is is noted under the new door's key, never for the rooms the list first held", async () => {
    const mercbot = elementAt({ left: 20, top: 30, width: 120, height: 120 });
    vi.stubGlobal("document", { querySelector: (selector) => (selector === ".mb-amazing [data-mercbot-face]" ? mercbot : null) });
    const chats = ref([{ id: "9" }, { id: "10" }]);
    const scope = effectScope();
    scope.run(() => useArrivalWelcomes({
      chats, amazing: ref(true), mode: () => "amazing", ownChatOpen: () => false, ownChat: () => null, madeOwnChat: ref(false),
      team: { bots: ref(null), people: ref(null) }, me: ref("2"), manages: ref(false), guideName: () => "Mercbot", homeName: () => "", cards: reactive({ welcome: null, setup: false })
    }));
    expect(takeRect("door:10")).toBe(null);
    chats.value = [{ id: "12" }, ...chats.value];
    await nextTick();
    expect(takeRect("door:12")).toEqual({ left: 20, top: 30, width: 120, height: 120 });
    scope.stop();
  });
});

describe("the cards and the door", () => {
  it("show a welcome's lines, with Let's get to know each other when it offers the chat", async () => {
    const { html } = await rendered(MercbotWelcomeCard, { welcome: welcomeWords({ kind: "switched", myName: "Anna" }) }, () => {}, { quiet: true });
    expect(textOf(html)).toContain("Hi Anna, welcome to Amazing!");
    expect(textOf(html)).toContain("Let's get to know each other");
  });

  it("an empty door row is one door, Start a room, opening New room", async () => {
    const acted = [];
    const { html } = await rendered(MercbotStartRoomDoor, { onAct: (picked) => acted.push(picked) }, (setup) => setup.start());
    expect(textOf(html)).toContain("Start a room");
    expect(html).toContain('aria-label="Door to a new room"');
    expect(acted).toEqual(["room"]);
  });
});
