import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { bareMount, bareMountChild } from "./bareMount.js";

// A first visit shows what can be tapped (plan item 29, plan-review gap 6): on a device's first room, its things glint
// in turn, 300 ms apart, with Mercbot's one line, once per device (shellPreferences `firstLookSeen`).
const {
  FIRST_LOOK_HALO_MS, FIRST_LOOK_LINE, FIRST_LOOK_STEP_MS, firstLookGlints, firstLookKinds, firstLookLength, firstLookSchedule
} = await import("../../src/components/mercbot/firstLookHints.js");
const { LABELS_MS, LONG_PRESS_MS, thingLabels, sceneThings } = await import("../../src/components/mercbot/tappables.js");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a room's things on a first visit", () => {
  it("glint in reading order, the sign and the \"+\" with them", () => {
    expect(firstLookKinds("kitchen")).toEqual(["door", "lamp", "remote", "sign", "screen", "clock", "cabinet", "board", "plus"]);
  });

  it("glint one after another, 300 ms apart, and then none", () => {
    expect([FIRST_LOOK_STEP_MS, firstLookSchedule(["door", "lamp", "clock"])]).toEqual([300, [
      { kind: "door", at: 0 }, { kind: "lamp", at: 300 }, { kind: "clock", at: 600 }, { kind: "", at: 900 }
    ]]);
  });

  it("glint on the device's first room alone, with Mercbot's line, and never again", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    shellPreferences.firstLookSeen = false;
    const room = { id: "4", title: "Kitchen", people: [], bots: [] };
    const first = bareMount(MercbotAmazingHeader, { bot: { id: "1", name: "Mercbot" }, room, roomTitle: "Kitchen" });
    const seen = [[first.setup.glint, first.setup.hint]];
    vi.advanceTimersByTime(300);
    seen.push([first.setup.glint, first.setup.hint]);
    vi.advanceTimersByTime(9 * 300);
    seen.push([first.setup.glint, shellPreferences.firstLookSeen]);
    first.unmount();
    const again = bareMount(MercbotAmazingHeader, { bot: { id: "1", name: "Mercbot" }, room, roomTitle: "Kitchen" });
    seen.push([again.setup.glint, again.setup.hint]);
    again.unmount();
    expect(seen).toEqual([["door", FIRST_LOOK_LINE], ["lamp", FIRST_LOOK_LINE], ["", true], ["", ""]]);
  });

  it("stops as the person leaves the room mid-way: no line left beside Mercbot in his own chat, no glint in the next place", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    shellPreferences.firstLookSeen = false;
    // His own "tap me" already said on this device's first three visits: nothing else of his to say there.
    shellPreferences.mercbotTapHints = 3;
    const shown = reactive({ room: { id: "4", title: "Kitchen", people: [], bots: [] }, roomTitle: "Kitchen" });
    const header = bareMountChild(MercbotAmazingHeader, () => ({ bot: { id: "1", name: "Mercbot" }, ...shown }));
    vi.advanceTimersByTime(300);
    shown.room = null;
    shown.roomTitle = "";
    await nextTick();
    const left = [header.state().glint, header.state().hint];
    vi.advanceTimersByTime(9 * 300);
    expect([left, [header.state().glint, header.state().hint]]).toEqual([["", ""], ["", ""]]);
    header.unmount();
  });
});

const KITCHEN = { id: "4", title: "Kitchen", kind: "public", madeBy: "1", people: [{ userId: 1, name: "Sam Bianchi" }], bots: [] };
const KITCHEN_THINGS = ["door", "screen", "remote", "cabinet", "clock", "lamp", "board"];
/** The kitchen's scene, its props read from `shown` each time, on a screen that does (`reduced`) or doesn't reduce motion. */
function kitchen(shown, { reduced = false } = {}) {
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: (query) => ({ matches: reduced && query.includes("reduce") }) });
  return bareMountChild(MercbotRoomScene, () => ({ chat: KITCHEN, me: "1", title: "Kitchen", ...shown }));
}

describe("a room's things glinting together", () => {
  it("start 300 ms apart, each a three-pulse halo of 2.4 s, so they overlap", () => {
    expect([FIRST_LOOK_HALO_MS, firstLookGlints(["door", "lamp", "clock"]), firstLookLength(firstLookGlints(["door", "lamp", "clock"]))])
      .toEqual([2400, { door: 0, lamp: 300, clock: 600 }, 3000]);
  });

  it("glint as a list, together, until the last one's halo ends", async () => {
    const shown = reactive({ glint: ["door", "lamp"] });
    const { state, unmount } = kitchen(shown);
    const seen = [{ ...state().glints }, state().pulsing("lamp"), state().labelled];
    vi.advanceTimersByTime(300 + 2400 - 1);
    seen.push({ ...state().glints });
    vi.advanceTimersByTime(1);
    seen.push({ ...state().glints });
    unmount();
    expect(seen).toEqual([{ door: 0, lamp: 300 }, true, [], { door: 0, lamp: 300 }, {}]);
  });

  it("keep glinting as one after another is named, never cut short", async () => {
    const shown = reactive({ glint: "door" });
    const { state, unmount } = kitchen(shown);
    vi.advanceTimersByTime(300);
    shown.glint = "lamp";
    await nextTick();
    const both = { ...state().glints };
    shown.glint = "";
    await nextTick();
    vi.advanceTimersByTime(2399);
    const still = { ...state().glints };
    vi.advanceTimersByTime(1);
    expect([both, still, { ...state().glints }]).toEqual([{ door: 0, lamp: 0 }, { door: 0, lamp: 0 }, {}]);
    unmount();
  });

  it("show their labels in place of the pulses where motion is reduced", () => {
    const { state, unmount } = kitchen(reactive({ glint: ["door", "lamp"] }), { reduced: true });
    const seen = [state().pulsing("door"), state().labelled];
    vi.advanceTimersByTime(2700);
    seen.push(state().labelled);
    unmount();
    expect(seen).toEqual([false, ["door", "lamp"], []]);
  });
});

describe("a long press on an empty part of a room", () => {
  const press = (target = null, x = 100) => ({ button: 0, pointerId: 1, clientX: x, target: { closest: () => target } });

  it("shows every thing's label for 3 s", () => {
    const { state, unmount } = kitchen(reactive({}));
    state().panStart(press());
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    const early = state().labelled;
    vi.advanceTimersByTime(1);
    state().panEnd(press());
    const shown = state().labelled;
    vi.advanceTimersByTime(LABELS_MS - 1);
    const still = state().labelled.length;
    vi.advanceTimersByTime(1);
    expect([LONG_PRESS_MS, LABELS_MS, early, shown, still, state().labelled]).toEqual([500, 3000, [], [...KITCHEN_THINGS, "plus"], 8, []]);
    unmount();
  });

  it("shows none for a press on a thing, a short press, or a drag", () => {
    const { state, unmount } = kitchen(reactive({}));
    state().panStart(press({ name: "a thing" }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    state().panEnd(press());
    state().panStart(press());
    vi.advanceTimersByTime(LONG_PRESS_MS - 100);
    state().panEnd(press());
    vi.advanceTimersByTime(100);
    state().panStart(press());
    state().panMove(press(null, 130));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    state().panEnd(press(null, 130));
    expect(state().labelled).toEqual([]);
    unmount();
  });

  it("names each thing as its peek does, under it, or over it where there's no room below", () => {
    const low = { kind: "cabinet", x: 100, y: 150, w: 80, h: 70 };
    expect(thingLabels([low], {})[0]).toEqual({ kind: "cabinet", text: "Files", x: 140, y: 146, above: true });
    expect(thingLabels(sceneThings("kitchen"), { chat: KITCHEN, title: "Kitchen" }).map(({ kind, text, x, y, above }) => `${kind} ${text} ${x},${y}${above ? " above" : ""}`)).toEqual([
      "door Door 47,180", "screen Computer 600,118", "remote Computer 386,176", "cabinet Files 722,130", "clock Recurring tasks 705,52",
      "lamp Lamp 320,78", "board Notice board 1110,200"
    ]);
  });
});
