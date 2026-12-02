import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The search palette (MercbotSearchPalette.vue): message text is searched on the server a moment after typing stops.
// The search route is a stand-in that answers, or refuses, as the test says; the clock is the test's.
const search = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    search: (text) => (text ? (search.answer instanceof Error ? Promise.reject(search.answer) : Promise.resolve(search.answer)) : Promise.resolve({ routines: [] }))
  }
}));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: async () => ({ plugins: [] }) } }));
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

afterEach(() => vi.useRealTimers());

async function typed(text) {
  vi.useFakeTimers();
  const palette = bareMount(MercbotSearchPalette, { chats: [], modelValue: true });
  await vi.advanceTimersByTimeAsync(0);
  palette.setup.query = text;
  await nextTick();
  await vi.advanceTimersByTimeAsync(150);
  return palette;
}

describe("the search palette's message search", () => {
  it("lists the messages the server found", async () => {
    search.answer = { messages: [{ id: "8", text: "kitchen tiles", chatId: "2", chatName: "Home", createdAt: "2026-12-01T10:00:00Z" }], files: [] };
    const palette = await typed("kitchen");
    expect(palette.setup.entries.map((entry) => entry.key)).toEqual(["message-8"]);
    expect([palette.setup.loading, palette.setup.searchProblem]).toEqual([false, ""]);
    palette.unmount();
  });

  it("says the search didn't answer, instead of No results, when the server refuses it", async () => {
    search.answer = Object.assign(new Error("Bad gateway"), { status: 502 });
    const palette = await typed("kitchen");
    expect(palette.setup.entries).toEqual([]);
    expect([palette.setup.loading, palette.setup.searchProblem]).toEqual([false, "Messages and files couldn't be searched just now. Try again."]);
    palette.unmount();
  });
});
