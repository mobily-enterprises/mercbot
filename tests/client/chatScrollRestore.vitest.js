import { nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";

// Coming back to a chat keeps the person's place in it (amazing mode, plan-review gap 2: "scrolled where she left it"):
// each chat's place is kept in memory as they leave it and given back as they return, unless they left it at its end or
// something new waits there, which they land on as before. Classic keeps opening a chat at its newest message. The
// browser's scroller is a stand-in that moves where it's told.
// What the chat panel provides its timeline, by key: whether it must draw every message now (timelineWindow.js).
const provided = vi.hoisted(() => new Map());
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: () => {}, onBeforeUnmount: () => {}, provide: (key, value) => provided.set(key, value) }));
const { scrollPlaces, useChatScroll } = await import("../../src/components/mercbot/useChatScroll.js");
const { TIMELINE_WHOLE_KEY } = await import("../../src/components/mercbot/timelineWindow.js");

const said = (id, role = "assistant", authorUserId = null) => ({ id, kind: "message", role, authorUserId });

describe("each chat's place, kept in memory", () => {
  it("gives back where the person left a chat", () => {
    const places = scrollPlaces();
    places.leave("a", { top: 600, atBottom: false, lastId: "m2" });
    expect(places.arrive("a", [said("m1"), said("m2")], "1")).toBe(600);
  });

  it("gives nothing back for a chat left at its newest message", () => {
    const places = scrollPlaces();
    places.leave("a", { top: 1500, atBottom: true, lastId: "m2" });
    expect(places.arrive("a", [said("m1"), said("m2")], "1")).toBe(null);
  });

  it("gives nothing back where a new message waits since the person left", () => {
    const places = scrollPlaces();
    places.leave("a", { top: 600, atBottom: false, lastId: "m2" });
    expect(places.arrive("a", [said("m1"), said("m2"), said("m3")], "1")).toBe(null);
  });

  it("still gives the place back after the person's own message from elsewhere", () => {
    const places = scrollPlaces();
    places.leave("a", { top: 600, atBottom: false, lastId: "m2" });
    expect(places.arrive("a", [said("m1"), said("m2"), said("m3", "user", "1")], "1")).toBe(600);
  });

  it("gives nothing back for a chat not left yet", () => {
    expect(scrollPlaces().arrive("b", [said("m1")], "1")).toBe(null);
  });
});

/** The chat panel's scrolling, with two chats to move between; `amazing` says which mode the shell is in. */
function panel(amazing) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  const element = {
    scrollTop: 0,
    scrollHeight: 2000,
    clientHeight: 500,
    scrollTo(options) {
      this.scrollTop = Math.min(options.top, this.scrollHeight - this.clientHeight);
    }
  };
  const chat = ref("a");
  const messages = { a: [said("a1"), said("a2")], b: [said("b1")] };
  const scroll = useChatScroll({
    scroller: ref(element), column: ref(null), dock: ref(null), messages: () => messages[chat.value], status: () => "",
    me: () => "1", chat: () => chat.value, restore: () => amazing
  });
  return { element, chat, scroll };
}

/** Opens chat a, scrolls up to 600, goes to chat b and reads it to its end, comes back to a: where a shows. */
async function backToChat(amazing) {
  const { element, chat, scroll } = panel(amazing);
  await nextTick();
  await nextTick();
  element.scrollTop = 600;
  scroll.updateScrollState();
  chat.value = "b";
  await nextTick();
  await nextTick();
  scroll.scrollToBottom("auto");
  chat.value = "a";
  await nextTick();
  await nextTick();
  return element.scrollTop;
}

describe("coming back to a chat", () => {
  it("shows it where the person left it, in amazing mode", async () => {
    expect(await backToChat(true)).toBe(600);
  });

  it("opens it at its newest message in Classic, as before", async () => {
    expect(await backToChat(false)).toBe(1500);
  });

  it("draws the chat whole to land on the place, which may be among the older messages a chat draws last", async () => {
    const amazing = [await backToChat(true), provided.get(TIMELINE_WHOLE_KEY)()];
    const classic = [await backToChat(false), provided.get(TIMELINE_WHOLE_KEY)()];
    expect([amazing, classic]).toEqual([[600, true], [1500, false]]);
  });
});
