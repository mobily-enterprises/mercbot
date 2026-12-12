import { computed, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An archived chat is read-only, so a welcome chat archived part-way waits at its step: nothing advances it, and the
// bot isn't shown typing, until it's back in use. The step's route is a stand-in that notes what it is asked; the pause
// passes on a clock the test moves.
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
const { useOnboarding } = await import("../../src/components/mercbot/useOnboarding.js");

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** The welcome chat at tone-set, archived, with the onboarding running on it. */
function archivedWelcome() {
  const chat = ref({ id: "41", onboardingStep: "tone-set", archivedAt: "2026-12-01T10:00:00.000Z" });
  const store = { loadMessages: async () => {}, appendMessages: () => {}, updateChat: () => {} };
  let shown = null;
  const mounted = bareMount({
    setup() {
      shown = useOnboarding({ currentChat: computed(() => chat.value), store, focusComposer: () => {}, reportFailure: () => {} });
      return () => null;
    }
  });
  return { chat, shown, unmount: mounted.unmount };
}

describe("an archived welcome chat", () => {
  it("waits at its step, the bot not typing", async () => {
    const welcome = archivedWelcome();
    await vi.advanceTimersByTimeAsync(600000);
    expect([asked, welcome.shown.onboardingTiming.value]).toEqual([[], null]);
    welcome.unmount();
  });

  it("goes on 1.5 s after it's back in use", async () => {
    const welcome = archivedWelcome();
    await vi.advanceTimersByTimeAsync(600000);
    welcome.chat.value = { ...welcome.chat.value, archivedAt: null };
    await nextTick();
    await vi.advanceTimersByTimeAsync(1499);
    const before = [...asked];
    await vi.advanceTimersByTimeAsync(1);
    expect([before, asked, welcome.shown.onboardingTiming.value?.status]).toEqual([[], [["41", "tone-set"]], "Typing"]);
    welcome.unmount();
  });
});
