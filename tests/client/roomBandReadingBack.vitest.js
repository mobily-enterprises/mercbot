import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A room's picture becomes the band while the person reads back (item 10): a scroll of the chat counts as theirs only
// right after they scrolled it (a wheel, a finger, or a key that scrolls: an arrow, Page Up or Down, Home, End, Space,
// pressed outside a text field). Enter in a card's field (a room renamed), its change then landing in the chat and the
// chat scrolling to show it, is no reading back.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = { id: "4", title: "Garden plans", kind: "public", people: [{ userId: 7, name: "Sam Bianchi" }], bots: [{ botId: 1, name: "Mercbot" }] };

let listeners = {};
const fire = (type, event) => { for (const listener of listeners[type] || []) listener({ type, ...event }); };
const headers = [];
afterEach(() => {
  for (const one of headers.splice(0)) one.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
/** A phone, its header in the room, and the chat's scroller `away` px from its end once scrolled. */
function room() {
  vi.useFakeTimers();
  listeners = {};
  vi.stubGlobal("window", {
    innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: false }),
    addEventListener: (type, listener) => { listeners[type] = [...(listeners[type] || []), listener]; },
    removeEventListener: () => {}
  });
  vi.stubGlobal("document", { hidden: true, querySelector: () => null });
  vi.stubGlobal("Element", class {});
  const one = bareMount(MercbotAmazingHeader, { bot: GUIDE, room: CHAT, roomTitle: "Garden plans" });
  headers.push(one);
  return one.setup;
}
const element = (matches) => Object.assign(new globalThis.Element(), { closest: (wanted) => (matches(wanted) ? {} : null) });
const textField = () => element((wanted) => wanted.includes("input"));
const page = () => element(() => false);
const scroller = () => Object.assign(new globalThis.Element(), {
  closest(wanted) { return wanted === ".mb-chat__scroller" ? this : null; }, scrollHeight: 2000, clientHeight: 500, scrollTop: 1200
});

describe("a room's band while reading back", () => {
  it("doesn't come from Enter in a card's field and the chat then scrolling on its own", () => {
    const setup = room();
    fire("keydown", { key: "Enter", target: textField() });
    fire("scroll", { target: scroller() });
    vi.advanceTimersByTime(150);
    expect(setup.banded).toBe(false);
  });

  it("comes from a key that scrolls the chat, once it stands still", () => {
    const setup = room();
    fire("keydown", { key: "PageUp", target: page() });
    fire("scroll", { target: scroller() });
    vi.advanceTimersByTime(150);
    expect(setup.banded).toBe(true);
  });
});
