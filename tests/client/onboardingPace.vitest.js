import { computed, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The welcome chat's own pauses (ONBOARDING_TIMING, before each step that doesn't wait on the person) are only there so
// each line arrives as a person reads, never to make them wait: the first walk found ~21 s of them before a new person
// could ask for anything (UX pass). The greeting, the name taken, the rename, "a bit about me" come after 1.5 s each, and
// the two explaining steps after 2.5 s; the reminder after three quiet minutes and the typing of a bot's first chat
// stay as they were. The step's route is a stand-in that notes what it is asked; the pauses pass on a clock the test
// moves.
const asked = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  chatsApi: {
    advance: async (chatId, step) => {
      asked.push([chatId, step]);
      return { messages: [], chat: null };
    }
  }
}));
const { ONBOARDING_TIMING } = await import("../../src/components/mercbot/chatsApi.js");
const { useOnboarding } = await import("../../src/components/mercbot/useOnboarding.js");

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** The welcome chat open at `step`, with the onboarding running on it. */
function welcomeAt(step) {
  const chat = ref({ id: "41", onboardingStep: step, archivedAt: null });
  const store = { loadMessages: async () => {}, appendMessages: () => {}, updateChat: () => {} };
  return bareMount({
    setup() {
      useOnboarding({ currentChat: computed(() => chat.value), store, focusComposer: () => {}, reportFailure: () => {} });
      return () => null;
    }
  });
}

/** What the step's route was asked just before `delay` ms had passed, and once it had. */
async function askedAround(delay) {
  await vi.advanceTimersByTimeAsync(delay - 1);
  const before = [...asked];
  await vi.advanceTimersByTimeAsync(1);
  return [before, [...asked]];
}

describe("the welcome chat's pauses", () => {
  it("are 1.5 s before each short step and 2.5 s before each explaining one, 11 s in all", () => {
    const welcome = ["start", "confirm", "rename", "about", "connect", "settle"];
    expect(welcome.map((step) => ONBOARDING_TIMING[step].delay)).toEqual([1500, 1500, 1500, 1500, 2500, 2500]);
    expect(welcome.reduce((total, step) => total + ONBOARDING_TIMING[step].delay, 0)).toBe(11000);
  });

  it("keep the reminder after three quiet minutes and a bot's first chat's typing", () => {
    expect([ONBOARDING_TIMING["await-nudge"].delay, ONBOARDING_TIMING["intro-greet"].delay, ONBOARDING_TIMING["intro-ask"].delay]).toEqual([180000, 2500, 1500]);
  });

  it("are waited before a short step: the greeting comes at 1.5 s, not before", async () => {
    const welcome = welcomeAt("start");
    expect(await askedAround(1500)).toEqual([[], [["41", "start"]]]);
    welcome.unmount();
  });

  it("are waited before an explaining step: connecting comes at 2.5 s, not before", async () => {
    const welcome = welcomeAt("connect");
    expect(await askedAround(2500)).toEqual([[], [["41", "connect"]]]);
    welcome.unmount();
  });
});
