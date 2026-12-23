import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botsApi } from "../../src/components/mercbot/botsApi.js";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { peopleApi } from "../../src/components/mercbot/homesApi.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useTeam } from "../../src/components/mercbot/useTeam.js";
import { promiseSteps } from "./settle.js";

// Entering a room (plan item 14): the home's bots and people (useTeam.js) and a loaded chat's news (useChatMessages.js
// catchUp) that answer while a move plays (Mercbot's flight into the room) go on the page once it has landed (morph.js
// movesLanded), as every face, name and message drawn from them is drawn again, a long frame mid-flight on a slow phone;
// with nothing playing, at once. The reads and the move are the test's: each answers and lands when the test says.
const moves = vi.hoisted(() => ({ playing: false, land: null }));
vi.mock("../../src/components/mercbot/morph.js", async (importOriginal) => ({
  ...(await importOriginal()),
  movesLanded: () => (moves.playing ? new Promise((land) => { moves.land = land; }) : Promise.resolve())
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { list: vi.fn() } }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ peopleApi: { members: vi.fn() }, roleLabel: (role) => role }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { messages: vi.fn() } }));

afterEach(() => {
  Object.assign(moves, { playing: false, land: null });
  vi.clearAllMocks();
});

/**
 * What `shown()` shows while the move plays once `read()`'s answer is in, then once the move has landed.
 * @param {() => Promise<unknown>} read
 * @param {() => unknown} shown
 */
async function midFlightThenLanded(read, shown) {
  moves.playing = true;
  const reading = read();
  await promiseSteps();
  const midFlight = shown();
  moves.land();
  await reading;
  return [midFlight, shown()];
}

describe("the home's lists read as Mercbot flies into a room", () => {
  it("puts the bots' list on the page once the move has landed", async () => {
    botsApi.list.mockResolvedValue({ bots: [{ id: "1", name: "Mercbot" }, { id: "2", name: "Chef" }] });
    const team = useTeam({ homeSlug: () => "casa", reportFailure: vi.fn() });
    const names = () => team.bots.value?.map((bot) => bot.name) ?? null;
    expect(await midFlightThenLanded(team.loadBots, names)).toEqual([null, ["Mercbot", "Chef"]]);
  });

  it("puts the people's list on the page once the move has landed", async () => {
    peopleApi.members.mockResolvedValue([{ userId: 1, displayName: "Anna Rossi" }]);
    const team = useTeam({ homeSlug: () => "casa", reportFailure: vi.fn() });
    const names = () => team.people.value?.map((person) => person.name) ?? null;
    expect(await midFlightThenLanded(team.loadPeople, names)).toEqual([null, ["Anna Rossi"]]);
  });

  it("puts both lists on the page at once when nothing moves", async () => {
    botsApi.list.mockResolvedValue({ bots: [{ id: "1", name: "Mercbot" }] });
    peopleApi.members.mockResolvedValue([{ userId: 1, displayName: "Anna Rossi" }]);
    const team = useTeam({ homeSlug: () => "casa", reportFailure: vi.fn() });
    team.loadBots();
    team.loadPeople();
    await promiseSteps();
    expect([team.bots.value.map((bot) => bot.name), team.people.value.map((person) => person.name), moves.land]).toEqual([["Mercbot"], ["Anna Rossi"], null]);
  });
});

describe("a loaded chat's news read as Mercbot flies into a room", () => {
  /** Chat 4 loaded with its first message, its news then bringing a second. */
  async function loadedChat() {
    chatsApi.messages.mockResolvedValueOnce({ messages: [{ id: 1, body: { text: "Balloons in the hall?" } }], cursor: "c1", more: false });
    const store = useChatMessages({ chats: ref([]), currentChatId: () => "4" });
    await store.loadMessages("4");
    chatsApi.messages.mockResolvedValueOnce({ messages: [{ id: 2, body: { text: "Yes, by the door." } }], cursor: "c2", more: false });
    return { store, ids: () => store.messagesByChat.value["4"].map((message) => message.id) };
  }

  it("puts the news on the page once the move has landed", async () => {
    const { store, ids } = await loadedChat();
    expect(await midFlightThenLanded(() => store.catchUp("4"), ids)).toEqual([[1], [1, 2]]);
  });

  it("puts the news on the page at once when nothing moves", async () => {
    const { store, ids } = await loadedChat();
    store.catchUp("4");
    await promiseSteps();
    expect([ids(), moves.land]).toEqual([[1, 2], null]);
  });
});
