import { computed, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The welcome chat's failures, each said in its own words like any other failure (never Vue's modal): a step the
// server didn't take, the chat's messages that didn't load (and then no step is scheduled), and a name choice that
// didn't go through. The routes are stand-ins that refuse; the steps' pauses pass on a clock the test moves.
const routes = vi.hoisted(() => ({ asked: [], advance: null, chooseName: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  chatsApi: {
    advance: async (chatId, step) => {
      routes.asked.push([chatId, step]);
      if (routes.advance) throw routes.advance;
      return { messages: [], chat: null };
    },
    chooseName: async () => {
      if (routes.chooseName) throw routes.chooseName;
      return { messages: [], chat: null };
    }
  }
}));
const { useOnboarding } = await import("../../src/components/mercbot/useOnboarding.js");

beforeEach(() => {
  Object.assign(routes, { asked: [], advance: null, chooseName: null });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The welcome chat open at `step`, its messages read by `loadMessages`; what it reports is noted in `said`. */
function welcomeAt(step, loadMessages = async () => {}) {
  const chat = ref({ id: "41", onboardingStep: step, archivedAt: null });
  const said = [];
  const store = { loadMessages, appendMessages: () => {}, updateChat: () => {} };
  let shown = null;
  const mounted = bareMount({
    setup() {
      shown = useOnboarding({ currentChat: computed(() => chat.value), store, focusComposer: () => {}, reportFailure: (text, error) => said.push([text, error]) });
      return () => null;
    }
  });
  return { shown, said, unmount: mounted.unmount };
}

describe("the welcome chat's failures", () => {
  it("says Mercbot couldn't continue when the server refuses a step", async () => {
    const refusal = Object.assign(new Error("down"), { status: 503 });
    routes.advance = refusal;
    const welcome = welcomeAt("tone-set");
    await vi.advanceTimersByTimeAsync(1500);
    expect([routes.asked, welcome.said]).toEqual([[["41", "tone-set"]], [["Mercbot couldn't continue just now. Reload to try again.", refusal]]]);
    welcome.unmount();
  });

  it("says the chat didn't load when its messages don't come", async () => {
    const refusal = Object.assign(new Error("down"), { status: 503 });
    const welcome = welcomeAt("tone-set", async () => { throw refusal; });
    await vi.advanceTimersByTimeAsync(0);
    expect(welcome.said).toEqual([["This chat didn't load. Reload to try again.", refusal]]);
    welcome.unmount();
  });

  it("schedules no step for a chat that didn't load", async () => {
    const welcome = welcomeAt("tone-set", async () => { throw new Error("down"); });
    await vi.advanceTimersByTimeAsync(600000);
    expect(routes.asked).toEqual([]);
    welcome.unmount();
  });

  it("says the choice didn't go through when a name isn't taken", async () => {
    const refusal = Object.assign(new Error("down"), { status: 503 });
    routes.chooseName = refusal;
    // At ask-name the caret goes to the message box when nothing has the keyboard: the page's focus is a stand-in's.
    vi.stubGlobal("document", { activeElement: null });
    const welcome = welcomeAt("ask-name");
    await welcome.shown.chooseName("Milo");
    expect(welcome.said).toEqual([["That choice didn't go through. Try again.", refusal]]);
    welcome.unmount();
  });
});
