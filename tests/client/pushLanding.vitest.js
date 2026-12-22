import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAND_AFTER_MS, chatOfTap, createLandings, landOnMessage, landingFor } from "../../src/components/mercbot/landing.js";

// Landing (amazing mode, plan item 17, P18, plan-review gap 4): Go there on a call, a tapped notification, and a page
// opened straight on a chat (item 9's deep entry) all land the same way: once the chat's messages are there, on what
// waits for the person (the newest card waiting for them, else the newest mention, else the latest), which glows once and
// takes the focus, so a screen reader is where the eye is.
const ME = "7";
const row = (extra = {}) => ({ id: "3", title: "Rome trip", kind: "public", place: {}, people: [{ userId: "8", name: "Anna" }], bots: [], ...extra });
const card = (id) => ({ id, kind: "choice", authorBotId: "5", body: { for: { id: ME }, question: "Send it?" } });
const mention = (id) => ({ id, authorUserId: "8", body: { mentionedPeople: [{ id: ME }] } });

describe("a notification's chat", () => {
  it("is the chat its address names, on this site only", () => {
    expect(chatOfTap("/w/home?chat=3")).toBe("3");
    expect(chatOfTap("/w/home?chat=3&x=1")).toBe("3");
    expect(chatOfTap("/w/home")).toBe("");
    expect(chatOfTap("https://evil.example/w/home?chat=3")).toBe("");
    expect(chatOfTap("//evil.example/w/home?chat=3")).toBe("");
  });
});

describe("where a chat lands", () => {
  it("lands on the newest card waiting for the person, else their newest mention", () => {
    const messages = [{ id: "10" }, mention("11"), card("12"), { id: "13" }];
    expect(landingFor(row({ unread: true, mentioned: true, readUpTo: "9", latest: messages[3] }), messages, ME)).toBe("12");
    const mentions = [{ id: "10" }, mention("11"), { id: "13" }];
    expect(landingFor(row({ unread: true, mentioned: true, readUpTo: "9", latest: mentions[2] }), mentions, ME)).toBe("11");
  });

  it("lands nowhere in particular when nothing waits there", () => {
    expect(landingFor(row({ latest: { id: "13" } }), [{ id: "13" }], ME)).toBe(null);
  });
});

describe("landings", () => {
  it("lands on what waited when it was expected, once its messages are there, never twice", () => {
    const landed = [];
    const landings = createLandings({ me: () => ME, land: (id, wait) => landed.push([id, wait]), now: () => 1000 });
    landings.expect("3", row({ unread: true, mentioned: true, readUpTo: "9", latest: { id: "13" } }));
    // Another chat opening first lands nothing.
    landings.arrived({ chatId: "4", messages: [{ id: "1" }] });
    // The room opens with its messages a little later (the row already read, here and on the server).
    landings.arrived({ chatId: "3", messages: [{ id: "10" }, mention("11"), { id: "13" }] });
    landings.arrived({ chatId: "3", messages: [{ id: "10" }, mention("11"), { id: "13" }] });
    expect(landed).toEqual([["11", LAND_AFTER_MS]]);
  });

  it("waits for the room's own opening to finish before landing, counted from when it was expected", () => {
    let time = 1000;
    const landed = [];
    const landings = createLandings({ me: () => ME, land: (id, wait) => landed.push([id, wait]), now: () => time });
    landings.expect("3", row({ unread: true, latest: card("12") }));
    time = 1600;
    landings.arrived({ chatId: "3", messages: [card("12")] });
    expect(landed).toEqual([["12", LAND_AFTER_MS - 600]]);
  });

  it("forgets a landing the person moved away from before it came", () => {
    const landed = [];
    const landings = createLandings({ me: () => ME, land: (id) => landed.push(id), now: () => 0 });
    landings.expect("3", row({ unread: true, latest: card("12") }));
    landings.expect("4", row({ id: "4", latest: { id: "40" } }));
    landings.arrived({ chatId: "3", messages: [card("12")] });
    expect(landed).toEqual([]);
  });
});

describe("landing on a message", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A message on the page, as the timeline draws it: what landing did to it is noted. */
  function pageWith(id) {
    const did = [];
    const classes = new Set();
    const element = {
      hasAttribute: () => false,
      setAttribute: (name, value) => did.push(["attribute", name, value]),
      scrollIntoView: (options) => did.push(["scroll", options.block]),
      focus: (options) => did.push(["focus", Boolean(options?.preventScroll)]),
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) }
    };
    const root = { querySelector: (selector) => (selector === `[data-message-id="${id}"]` ? element : null) };
    return { root, did, classes };
  }

  it("scrolls to it, makes it focusable and focuses it, and makes it glow once", async () => {
    const page = pageWith("12");
    const landed = landOnMessage("12", { root: page.root, reduced: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(await landed).toBe(true);
    expect(page.did).toEqual([["scroll", "center"], ["attribute", "tabindex", "-1"], ["focus", true]]);
    expect([...page.classes]).toEqual(["mb-landed"]);
    vi.advanceTimersByTime(600);
    expect([...page.classes]).toEqual([]);
  });

  it("glows still, not pulsing, where motion is reduced", async () => {
    const page = pageWith("12");
    const landed = landOnMessage("12", { root: page.root, reduced: true });
    await vi.advanceTimersByTimeAsync(0);
    await landed;
    expect([...page.classes]).toEqual(["mb-landed--still"]);
  });

  it("gives up quietly when the message never shows", async () => {
    const page = pageWith("99");
    const landed = landOnMessage("12", { root: page.root, reduced: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await landed).toBe(false);
    expect(page.did).toEqual([]);
  });
});
