import { readFileSync } from "node:fs";
import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// The small screen as the computer's switch (plan item 12): in every room and beside Mercbot, off it says "Off" with its
// power light dim, and its peek offers Turn on; starting it shows the start's step on the little screen; on, its live
// picture with its power light lit, and its peek offers Make big, Turn off and Take over; a start that failed says
// "Can't start" with Try again. Turn off is direct, with Undo. The computer's picture and the routes are stand-ins.
const routes = vi.hoisted(() => ({ asked: [], refuse: null }));
vi.mock("../../src/components/mercbot/computerApi.js", async (actual) => ({
  ...(await actual()),
  computerApi: {
    wake: (chatId) => (routes.asked.push(["wake", chatId]), Promise.resolve({ state: "waking" })),
    retry: (chatId, start) => (routes.asked.push(["retry", chatId, start]), Promise.resolve({ state: "waking" })),
    sleep: (chatId) => (routes.asked.push(["sleep", chatId]), routes.refuse ? Promise.reject(routes.refuse) : Promise.resolve({ state: "asleep" }))
  }
}));
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { name: "MercbotVncScreen", render: () => null } }));
const { resetShownScreen, shownScreen } = await import("./sharedScreenDouble.js");
const { default: MercbotScreenSlot } = await import("../../src/components/mercbot/MercbotScreenSlot.vue");
const { headerPeekHost, peekOf } = await import("../../src/components/mercbot/tappables.js");
const { amazingActs } = await import("../../src/components/mercbot/amazingActs.js");
const { createComputerPower } = await import("../../src/components/mercbot/computerPower.js");

const START = { id: "31", phase: "desktop", step: 3, steps: 4, cold: false, startedAt: "", now: "", boundMs: 60000, retrying: false, failed: false };

beforeEach(() => {
  routes.asked = [];
  routes.refuse = null;
  resetShownScreen({ heard: true });
});

/** The slot's words and what it says it is (its data-screen), with the computer as `picture` says. */
async function slotShows(picture) {
  resetShownScreen({ heard: true, ...picture });
  const { html, text } = await rendered(MercbotScreenSlot, { chatId: "9" });
  return { text, screen: /data-screen="([^"]*)"/u.exec(html)[1], lit: /mb-screen-slot__light--on/u.test(html) };
}

describe("the small screen as the computer's switch", () => {
  it("says Off, its power light dim, while the computer is off", async () => {
    expect(await slotShows({ state: "asleep" })).toEqual({ text: "Off", screen: "dark", lit: false });
  });

  it("shows the start's phase and step on the little screen while it starts", async () => {
    expect(await slotShows({ state: "waking", start: START })).toEqual({ text: "Starting the desktop… Step 3 of 4", screen: "starting", lit: false });
  });

  it("says it's waking while its server hasn't said its phase", async () => {
    expect((await slotShows({ state: "waking" })).text).toBe("Waking the computer…");
  });

  it("lights its power light while the computer is on", async () => {
    expect((await slotShows({ state: "awake" })).lit).toBe(true);
  });

  it("says Can't start, with Try again, when its start failed, and Try again starts it again", async () => {
    const shows = await slotShows({ state: "asleep", start: { ...START, failed: true }, error: "The desktop didn't start." });
    resetShownScreen({ heard: true, state: "asleep", start: { ...START, failed: true } });
    await rendered(MercbotScreenSlot, { chatId: "9" }, (setup) => setup.startAgain());
    resetShownScreen({ heard: true, state: "asleep", error: "Refused." });
    await rendered(MercbotScreenSlot, { chatId: "9" }, (setup) => setup.startAgain());
    expect([shows, routes.asked]).toEqual([{ text: "Can't start Try again", screen: "cantstart", lit: false }, [["retry", "9", "31"], ["wake", "9"]]]);
  });

  it("tells its place what the computer is, for its peek: nothing until it's heard, then off, starting, on or failed", async () => {
    resetShownScreen({ heard: false });
    const told = [];
    const mounted = bareMountChild(MercbotScreenSlot, () => ({ chatId: "9", onPower: (power) => told.push(power) }));
    for (const picture of [{ heard: true, state: "asleep" }, { state: "waking" }, { state: "awake" }, { state: "asleep", error: "No." }]) {
      Object.assign(shownScreen, picture);
      await nextTick();
    }
    mounted.unmount();
    expect(told).toEqual(["", "off", "starting", "on", "failed"]);
  });

  it("doesn't pulse its step dot with reduced motion", () => {
    const css = readFileSync(new URL("../../src/components/mercbot/MercbotScreenSlot.vue", import.meta.url), "utf8");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.mb-screen-slot__dot \{\s+animation: none;/u);
  });
});

describe("the computer's peek, from its screen or its remote", () => {
  const actions = (kind, computer) => peekOf(kind, { chat: { id: "9" }, computer }, {}).actions.map((action) => [action.label, action.primary]);

  it("offers Turn on while it's off, or its start failed", () => {
    expect([actions("screen", "off"), actions("remote", "failed")]).toEqual([[["Turn on", true]], [["Turn on", true]]]);
  });

  it("offers Make big first, then Turn off and Take over, while it's on", () => {
    expect([actions("screen", "on"), actions("remote", "on")]).toEqual([
      [["Make big", true], ["Turn off", false], ["Take over", false]],
      [["Make big", true], ["Turn off", false], ["Take over", false]]
    ]);
  });

  it("offers Make big and Turn off while it starts, and Make big before anything's heard", () => {
    expect([actions("screen", "starting"), actions("screen", "")]).toEqual([[["Make big", true], ["Turn off", false]], [["Make big", true]]]);
  });

  it("says what it is, off or on", () => {
    const line = (computer) => peekOf("screen", { chat: { id: "9" }, computer }, {}).line;
    expect([line("off"), line("starting"), line("on")]).toEqual(["It's off. Turn it on to use it.", "It's starting.", "Watch it work, or take over."]);
  });

  it("peeks first beside Mercbot or a den's bot, as in a room: the header's other things act at their first tap", () => {
    const host = headerPeekHost(() => 0);
    const taps = [host.tap("screen:monitor"), host.open, host.tap("screen:monitor"), host.tap("mercbot:"), host.tap("door:return")];
    expect(taps).toEqual(["peek", "screen:monitor", "act", "act", "act"]);
  });

  it("turns it on and off through the shell, as a tile or a tap would", () => {
    const asked = [];
    const run = amazingActs({
      currentChatId: () => "9", selectChat() {}, openOwnChat() {}, openRoomCard() {}, cards: {}, show: {}, memberCards: {}, askLeave() {},
      open: { turnOn: (chatId) => asked.push(["on", chatId]), turnOff: (chatId) => asked.push(["off", chatId]), computer: (target) => asked.push(["big", target.chatId]) }
    });
    for (const action of ["turnon", "turnoff", "watch"]) run({ thing: "screen", action, place: { chat: { id: "4" } } });
    expect(asked).toEqual([["on", "4"], ["off", "4"], ["big", "4"]]);
  });
});

describe("Turn off", () => {
  function power() {
    const said = [];
    const failures = [];
    return { said, failures, power: createComputerPower({ notify: (text, action) => said.push([text, action]), reportFailure: (text, error) => failures.push([text, error.code]) }) };
  }

  it("turns it off at once, saying so with Turn on to undo it", async () => {
    const { said, power: switcher } = power();
    await switcher.turnOff("9");
    const [[text, action]] = said;
    await action.handler();
    expect([text, action.label, routes.asked]).toEqual(["Turned the computer off.", "Turn on", [["sleep", "9"], ["wake", "9"]]]);
  });

  it("hands a refusal to the shell, which says the server's words (someone else is using it)", async () => {
    routes.refuse = Object.assign(new Error("Sam is using the computer. Wait until they hand it back."), { status: 409, code: "computer_driven" });
    const { said, failures, power: switcher } = power();
    await switcher.turnOff("9");
    expect([said, failures]).toEqual([[], [["The computer didn't turn off. Try again.", "computer_driven"]]]);
  });

  it("turns it on", async () => {
    await power().power.turnOn("9");
    expect(routes.asked).toEqual([["wake", "9"]]);
  });
});
