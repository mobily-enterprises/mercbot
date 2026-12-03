import { h, nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A bot thinking or working on a reply plays tricks (D-228, the person's request of 2026-12-03): a backflip, a spin, a
// bounce, a wobble, a twirl and a hop, one after another with a rest between, never the same twice in a row; and the
// status line's "Thinking it over" rolls through other thinking words. Nothing plays for someone who asks for less
// motion, nor on a still face. The page's clock is the test's (fake timers); the dice are the test's (Math.random).
vi.mock("vuetify", () => ({ useTheme: () => ({ current: { value: { dark: false, colors: {} } } }) }));
vi.mock("../../src/components/mercbot/MercbotPill.vue", () => ({ default: { render: () => null } }));

const { default: MercbotAvatar } = await import("../../src/components/mercbot/MercbotAvatar.vue");
const { default: MercbotStatusLine } = await import("../../src/components/mercbot/MercbotStatusLine.vue");

const BOT = { id: "7", name: "Chef", color: "#E65100", shape: "storm" };
let reduced = false;
beforeEach(() => {
  reduced = false;
  vi.useFakeTimers();
  vi.stubGlobal("window", { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" && reduced }) });
  // The dice, in turn: 0.1, 0.5, 0.9, 0.3, 0.7, and again.
  let roll = 0;
  vi.spyOn(Math, "random").mockImplementation(() => [0.1, 0.5, 0.9, 0.3, 0.7][roll++ % 5]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A component mounted with props the test changes; `state()` is its own refs. */
function mount(component, props) {
  let instance = null;
  const mounted = bareMount({ render: () => h(component, { ...props, ref: (found) => { if (found) instance = found.$; } }) });
  return { state: () => instance.setupState, unmount: mounted.unmount };
}

/** The tricks played over `ms` of the page's clock, in order, read every 100ms: a rest (null) between each two. */
function watchTricks(face, ms) {
  const played = [];
  let resting = true;
  for (let at = 0; at < ms; at += 100) {
    vi.advanceTimersByTime(100);
    const trick = face.state().trick;
    if (trick && (resting || trick !== played.at(-1))) played.push(trick);
    resting = !trick;
  }
  return played;
}

describe("a bot's tricks while it thinks (D-228)", () => {
  it("plays a backflip, a hop, a wobble, a bounce and a spin in turn, resting between, never one twice in a row", () => {
    const face = mount(MercbotAvatar, reactive({ bot: BOT, state: "thinking" }));
    expect(face.state().trick, "none before the first").toBe(null);
    vi.advanceTimersByTime(450);
    expect(face.state().trick).toBe("backflip");
    expect(face.state().classes).toContain("mb-face--trick-backflip");
    expect(watchTricks(face, 16000)).toEqual(["backflip", "hop", "wobble", "bounce", "spin", "backflip"]);
    face.unmount();
  });

  it("keeps playing as thinking turns to working, and stops at once when the bot is done", async () => {
    const props = reactive({ bot: BOT, state: "thinking" });
    const face = mount(MercbotAvatar, props);
    vi.advanceTimersByTime(450);
    props.state = "working";
    await nextTick();
    expect(watchTricks(face, 4500)).toEqual(["backflip", "hop"]);
    props.state = "happy";
    await nextTick();
    expect(face.state().trick).toBe(null);
    expect(watchTricks(face, 20000)).toEqual([]);
    face.unmount();
  });

  it("plays none for someone who asks for less motion, and none on a still face", () => {
    reduced = true;
    const calm = mount(MercbotAvatar, reactive({ bot: BOT, state: "working" }));
    expect(watchTricks(calm, 20000)).toEqual([]);
    expect(calm.state().classes).not.toContain("mb-face--trick-backflip");
    calm.unmount();
    reduced = false;
    const still = mount(MercbotAvatar, reactive({ bot: BOT, state: "working", still: true }));
    expect(watchTricks(still, 20000)).toEqual([]);
    still.unmount();
  });
});

describe("the status line while a bot thinks it over (D-228)", () => {
  it("rolls through thinking words every 2.4 seconds, the words read aloud staying \"Thinking it over\"", () => {
    const line = mount(MercbotStatusLine, reactive({ status: "Thinking it over", faces: [BOT], mood: "thinking" }));
    const words = [line.state().word];
    for (let step = 0; step < 6; step += 1) {
      vi.advanceTimersByTime(2400);
      words.push(line.state().word);
    }
    expect(words).toEqual(["Thinking it over", "Pondering", "Mulling it over", "Working it out", "Connecting the dots", "Putting it together", "Thinking it over"]);
    expect(line.state().rolling).toBe(true);
    line.unmount();
  });

  it("rolls the server's \"Thinking it over…\" too, each word with its ellipsis, but not a long think that says how long", () => {
    const line = mount(MercbotStatusLine, reactive({ status: "Thinking it over…", faces: [BOT], mood: "working" }));
    vi.advanceTimersByTime(2400);
    expect([line.state().rolling, line.state().word]).toEqual([true, "Pondering…"]);
    line.unmount();
    const long = mount(MercbotStatusLine, reactive({ status: "Thinking it over (40 s)…", faces: [BOT] }));
    vi.advanceTimersByTime(2400);
    expect([long.state().rolling, long.state().word]).toEqual([false, "Thinking it over (40 s)…"]);
    long.unmount();
  });

  it("shows a step a bot names as it is, and holds \"Thinking it over\" still for someone who asks for less motion", () => {
    const step = mount(MercbotStatusLine, reactive({ status: "Reading the page…", faces: [BOT] }));
    vi.advanceTimersByTime(10000);
    expect([step.state().rolling, step.state().word]).toEqual([false, "Reading the page…"]);
    step.unmount();
    reduced = true;
    const calm = mount(MercbotStatusLine, reactive({ status: "Thinking it over", faces: [BOT], mood: "thinking" }));
    vi.advanceTimersByTime(10000);
    expect([calm.state().rolling, calm.state().word]).toEqual([false, "Thinking it over"]);
    calm.unmount();
  });
});
