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
// The home's own apps (GET …/apps): Calendar, or a refusal while `failing`.
const apps = vi.hoisted(() => ({ failing: false }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    list: async () => {
      if (apps.failing) throw Object.assign(new Error("Bad gateway"), { status: 502 });
      return { apps: [{ id: "5", slug: "calendar", name: "Calendar", kind: "app" }] };
    }
  }
}));
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

afterEach(() => {
  vi.useRealTimers();
  search.asked = [];
  archived.asked = [];
  archived.chats = [];
  apps.failing = false;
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

// The home's public rooms the person isn't in (the sidebar's faded rows, D-125: opening one from search joins it) are
// found by name as the person's own chats are, tagged, and aren't listed before anything is typed.
describe("the search palette's public rooms the person isn't in", () => {
  const allotment = { id: "40", kind: "public", title: "Allotment", people: [{ userId: "7", name: "Ben Rossi" }], bots: [], place: null, visiting: true };

  it("finds one by its name, tagged as one the person isn't in", async () => {
    search.answer = { routines: [], messages: [], files: [] };
    vi.useFakeTimers();
    const palette = bareMount(MercbotSearchPalette, { chats: [], publicRooms: [allotment], me: "1", modelValue: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(palette.setup.entries.filter((entry) => entry.kind === "chat")).toEqual([]);
    palette.setup.query = "allot";
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(palette.setup.entries.map((entry) => [entry.key, entry.title, entry.tag])).toEqual([["chat-40", "Allotment", "not in it"]]);
    palette.unmount();
  });
});

// The apps it finds (the home's own and those it connects) are read as it opens: a read that failed is said, never that
// nothing matches an app's name, and is read again with the next search.
describe("the search palette's apps", () => {
  it("says the apps couldn't be searched, instead of Nothing matches, when their read failed, and finds them once it answers", async () => {
    search.answer = { routines: [], messages: [], files: [] };
    apps.failing = true;
    const palette = await typed("calendar");
    expect(palette.setup.entries).toEqual([]);
    expect([palette.setup.nothingFound, palette.setup.searchProblem]).toEqual([false, "Apps couldn't be searched just now. Try again."]);
    apps.failing = false;
    palette.setup.query = "calend";
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect([palette.setup.entries.map((entry) => entry.key), palette.setup.searchProblem]).toEqual([["botapp-5"], ""]);
    palette.unmount();
  });
});

// What a search that finds nothing says, as every other search in Mercbot says it, and the ways on it offers: the help
// centre searched for the same words, Add bots and New room (User experience pass).
describe("the search palette with nothing found", () => {
  it("says nothing matches what was typed, and offers the help centre's search, Add bots and New room", async () => {
    search.answer = { messages: [], files: [], routines: [] };
    const palette = await typed("how do I add a bot");
    expect(palette.setup.emptyWords).toBe("Nothing matches “how do I add a bot”.");
    expect(palette.setup.entries.map((entry) => [entry.id, entry.title])).toEqual([
      ["help", "Search the help for “how do I add a bot”"],
      ["newBot", "Add bots"],
      ["newChat", "New room"]
    ]);
    expect(palette.setup.entries[0].search).toBe("how do I add a bot");
    palette.unmount();
  });

  it("offers nothing while the server's search is still on its way", async () => {
    vi.useFakeTimers();
    const palette = bareMount(MercbotSearchPalette, { chats: [], modelValue: true });
    await vi.advanceTimersByTimeAsync(0);
    palette.setup.query = "zebra";
    await nextTick();
    expect([palette.setup.entries, palette.setup.loading]).toEqual([[], true]);
    palette.unmount();
  });
});
