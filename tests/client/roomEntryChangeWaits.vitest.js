import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// Entering a room (plan item 14): the chat changes at once and the header takes the room some frames later, once its
// messages are drawn (MercbotAmazingHeader.vue), when Mercbot's flight in starts. What waits for the moves a change
// starts (morph.js changeLanded: a new bot's accent, which rebuilds the whole theme) waits from the chat's change, as
// Mercbot's place is noted then, not only once his flight starts: a change made with the chat went on before the flight,
// and its garbage was collected mid-flight, a long frame on a slow phone. The page's frames are drawn when the test says.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const { changeLanded } = await import("../../src/components/mercbot/morph.js");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const ROOM = { id: "7", title: "Launch party", members: [], bots: [] };

let frames = [];
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  frames = [];
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", { hidden: false, querySelector: () => null });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The next `count` frames drawn. */
async function draw(count) {
  for (let frame = 0; frame < count; frame += 1) {
    const due = frames;
    frames = [];
    for (const callback of due) callback(0);
    await nextTick();
  }
}

describe("a change made as a room opens", () => {
  it("waits for Mercbot's flight in, not only from the frame it starts", async () => {
    const props = reactive({ bot: BOT, room: null, ownChat: "3", chatRead: true });
    const { state } = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
    await nextTick();
    // His face, where the header draws it in his own chat.
    const face = { getBoundingClientRect: () => ({ left: 93, top: 35, width: 204, height: 204 }) };
    state().header = { querySelector: (selector) => (selector === "[data-mercbot-face]" ? face : null) };
    // The room opens, its messages on their way: the header waits for them before taking it.
    Object.assign(props, { room: ROOM, ownChat: "", chatRead: false });
    let landed = false;
    changeLanded().then(() => { landed = true; });
    await nextTick();
    await draw(3);
    expect([state().shownRoom?.id || "", landed]).toEqual(["", false]);
  });
});
