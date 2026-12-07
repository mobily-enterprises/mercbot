import { computed, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The welcome chat's tone question: a choice card (purpose "home-tone") that waits on the person, like the question about
// the home's people; once it is answered the server's chat is at "tone-set", which the page advances after the bot's
// short typing pause, as it does "people-offer". The step's route is a stand-in that notes what it is asked; the pause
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

/** The welcome chat open at `step`, with the onboarding running on it. */
function welcomeAt(step) {
  const chat = ref({ id: "41", onboardingStep: step, archivedAt: null });
  const store = { loadMessages: async () => {}, appendMessages: () => {}, updateChat: () => {} };
  let shown = null;
  const mounted = bareMount({
    setup() {
      shown = useOnboarding({ currentChat: computed(() => chat.value), store, focusComposer: () => {}, reportFailure: () => {} });
      return () => null;
    }
  });
  return { shown, unmount: mounted.unmount };
}

describe("the welcome chat's tone question", () => {
  it("advances the chat at tone-set after 1.5 s, saying the bot is typing", async () => {
    const welcome = welcomeAt("tone-set");
    await vi.advanceTimersByTimeAsync(1499);
    const before = [...asked];
    await vi.advanceTimersByTimeAsync(1);
    expect([before, asked, welcome.shown.onboardingTiming.value?.status]).toEqual([[], [["41", "tone-set"]], "Typing"]);
    welcome.unmount();
  });

  it("waits on the person's answer while the card asks it", async () => {
    const welcome = welcomeAt("home-tone");
    await vi.advanceTimersByTimeAsync(600000);
    expect([asked, welcome.shown.onboardingTiming.value]).toEqual([[], null]);
    welcome.unmount();
  });
});
