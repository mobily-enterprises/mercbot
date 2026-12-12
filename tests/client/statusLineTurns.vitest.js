import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// Several bots working in one chat take turns on the status line (the owner, 10 Dec): each in turn steps forward, its
// name and its own step shown, every TURN_MS; what is read out names them all once and doesn't change with each turn.
// One bot's line is as before. The page's clock is the test's.
vi.mock("vuetify", () => ({ useTheme: () => ({ current: { value: { dark: false, colors: {} } } }) }));
vi.mock("../../src/components/mercbot/MercbotPill.vue", () => ({ default: { render: () => null } }));
const { default: MercbotStatusLine } = await import("../../src/components/mercbot/MercbotStatusLine.vue");
const { TURN_MS } = await import("../../src/components/mercbot/thinkingMotion.js");

const PANTRY = { id: "1", name: "Pantry", color: "#2E7D32", shape: "round" };
const MERCBOT = { id: "2", name: "Mercbot", color: "#000000", shape: "round" };
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
});
afterEach(() => {
  vi.useRealTimers();
});
const mount = (props) => bareMountChild(MercbotStatusLine, () => props);
const shown = (line) => [line.state().onStage?.name ?? null, line.state().word];

describe("the status line with several bots working", () => {
  it("gives each bot a turn, with its own step or the thinking words, and reads out all their names", async () => {
    const props = reactive({ status: "Thinking it over", faces: [PANTRY, MERCBOT], steps: { 2: "Reading the app-building skill" } });
    const line = mount(props);
    const turns = [shown(line)];
    for (let turn = 0; turn < 2; turn += 1) {
      vi.advanceTimersByTime(TURN_MS);
      await nextTick();
      turns.push(shown(line));
    }
    expect(turns).toEqual([["Pantry", "Thinking it over"], ["Mercbot", "Reading the app-building skill"], ["Pantry", "Thinking it over"]]);
    expect(line.state().together).toBe("Pantry and Mercbot are working");
    line.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  // The shell's `status` is the newest step any bot in the chat named (useChatWork workByChat): on the turn of a bot
  // that hasn't named one yet, that step is another bot's, never shown under this one's name.
  it("shows the thinking words on the turn of a bot that hasn't named a step, never another bot's step", async () => {
    const props = reactive({ status: "Opening facebook.com…", faces: [PANTRY, MERCBOT], steps: { 1: "", 2: "Opening facebook.com…" } });
    const line = mount(props);
    const turns = [shown(line)];
    vi.advanceTimersByTime(TURN_MS);
    await nextTick();
    turns.push(shown(line));
    expect(turns).toEqual([["Pantry", "Thinking it over"], ["Mercbot", "Opening facebook.com…"]]);
    line.unmount();
  });

  it("keeps one bot's line as it was: no turns, its status as it is", () => {
    const line = mount(reactive({ status: "Reading the page…", faces: [MERCBOT], steps: { 2: "Reading the page…" } }));
    vi.advanceTimersByTime(TURN_MS * 3);
    expect(shown(line)).toEqual([null, "Reading the page…"]);
    line.unmount();
  });
});
