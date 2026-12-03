import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The search palette (MercbotSearchPalette.vue): message text is searched on the server a moment after typing stops.
// The search route is a stand-in that answers, or refuses, as the test says; the clock is the test's.
const search = vi.hoisted(() => ({ answer: null, asked: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    search: (text) => {
      search.asked.push(text);
      return text ? (search.answer instanceof Error ? Promise.reject(search.answer) : Promise.resolve(search.answer)) : Promise.resolve({ routines: [{ id: "1", name: "Morning news" }] });
    }
  }
}));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [] }) } }));
// The archived chats route: those whose title has the typed letters in order, as the server finds them.
const archived = vi.hoisted(() => ({ asked: [], chats: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { archived: async ({ q }) => (archived.asked.push(q), { chats: archived.chats, next: null }) }
}));
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

afterEach(() => {
  vi.useRealTimers();
  search.asked = [];
  archived.asked = [];
  archived.chats = [];
});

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
    expect([palette.setup.loading, palette.setup.searchProblem]).toEqual([false, "Routines, archived chats, messages and files couldn't be searched just now. Try again."]);
    palette.unmount();
  });
});

describe("the search palette's routines", () => {
  const morning = { id: "4", name: "Morning news", schedule: "Every day at 08:00", botName: "Chef", chatId: "2", chatName: "Kitchen" };

  it("are asked of the server with the typed letters, never read whole as it opens", async () => {
    search.answer = { routines: [morning], messages: [], files: [] };
    const palette = await typed("mnn");
    expect(search.asked).toEqual(["mnn"]);
    expect(palette.setup.entries.map((entry) => entry.key)).toEqual(["routine-4"]);
    palette.unmount();
  });

  it("are found from the first letter typed", async () => {
    search.answer = { routines: [morning], messages: [], files: [] };
    const palette = await typed("m");
    expect(search.asked).toEqual(["m"]);
    expect(palette.setup.entries.filter((entry) => entry.kind === "routine").map((entry) => entry.key)).toEqual(["routine-4"]);
    palette.unmount();
  });
});

describe("the search palette's archived chats", () => {
  it("are asked of the server with the typed letters a moment after typing stops, and listed tagged archived", async () => {
    search.answer = { routines: [], messages: [], files: [] };
    archived.chats = [{ id: "31", kind: "public", title: "Old budget", archivedAt: "2026-11-01T10:00:00.000Z", people: [], bots: [], place: {} }];
    const palette = await typed("bdg");
    expect(archived.asked).toEqual(["bdg"]);
    expect(palette.setup.entries.map((entry) => [entry.key, entry.tag])).toEqual([["chat-31", "archived"]]);
    palette.unmount();
  });
});
