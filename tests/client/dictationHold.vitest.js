import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// Hold to talk (useDictation.js): the mic button or Ctrl+D held down listens until it's let go, past 350 ms; a quick
// click leaves it listening until the next press, which stops it. The browser's recognition is a stand-in that ends
// (onEnd) when it's told to stop, as the browser's does a moment later; the clock is the test's.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onBeforeUnmount: () => {} }));
const sessions = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/voice.js", () => ({
  UNSUPPORTED: "unsupported",
  voiceSupported: () => true,
  checkMicrophone: async () => {},
  microphoneProblem: (error) => String(error),
  listen: (handlers) => {
    const session = { stop: vi.fn(() => queueMicrotask(() => handlers.onEnd(""))) };
    sessions.push(session);
    return session;
  }
}));
const { useDictation } = await import("../../src/components/mercbot/useDictation.js");

afterEach(() => {
  vi.useRealTimers();
  sessions.length = 0;
});

/** The mic pressed, held `heldMs` and let go: the recognition's stops and whether it's still listening. */
async function heldFor(heldMs) {
  vi.useFakeTimers();
  const text = ref("");
  const draft = computed({ get: () => text.value, set: (value) => { text.value = value; } });
  const dictation = useDictation({ draft, chatId: () => "7", botId: () => null, focusComposer: () => {}, voiceEnded: () => {} });
  dictation.dictationPress();
  await vi.advanceTimersByTimeAsync(heldMs);
  dictation.dictationRelease();
  await vi.advanceTimersByTimeAsync(0);
  return { dictation, stops: sessions.map((session) => session.stop.mock.calls.length), listening: dictation.dictating.value };
}

describe("the mic held down", () => {
  it("stops listening as it's let go, past 350 ms", async () => {
    const { stops, listening } = await heldFor(351);
    expect([stops, listening]).toEqual([[1], false]);
  });

  it("let go at 350 ms, keeps listening, as a click", async () => {
    const { stops, listening } = await heldFor(350);
    expect([stops, listening]).toEqual([[0], true]);
  });

  it("clicked, keeps listening until the next press, which stops it", async () => {
    const { dictation, stops, listening } = await heldFor(200);
    dictation.dictationPress();
    await vi.advanceTimersByTimeAsync(600);
    dictation.dictationRelease();
    await vi.advanceTimersByTimeAsync(0);
    expect([stops, listening, sessions.map((session) => session.stop.mock.calls.length), dictation.dictating.value]).toEqual([[0], true, [1], false]);
  });
});
