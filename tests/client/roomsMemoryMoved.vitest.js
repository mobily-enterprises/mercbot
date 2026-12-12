import { effectScope, nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";

// A bot card's Rooms memory (D-113) while the card moves to another bot: an answer for the bot left is dropped, a read
// that fails marks the card failed only for the bot still shown, and the memory and count shown are cleared as the card
// moves. The routes are stand-ins whose answers each test gives, as the server would, in the order it chooses.
const reads = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    roomsMemory: (botId) => new Promise((resolve, reject) => reads.push({ botId, resolve, reject })),
    commonKnowledgeCount: async () => ({ count: 50, more: true })
  }
}));
const { useRoomsMemory } = await import("../../src/components/mercbot/useRoomsMemory.js");

const MEMORY = (botId) => ({ roomsMemory: { text: `## Garden\n- bot ${botId}`, madeAt: "2026-11-22T14:05:00.000Z", tokens: 9 } });

/** The card of bot "7" at `tab`, its failures noted in `failures`. */
function cardOf(tab = "details") {
  reads.length = 0;
  const botId = ref("7");
  const shownTab = ref(tab);
  const failures = [];
  const scope = effectScope();
  const memory = scope.run(() => useRoomsMemory({ bot: () => ({ id: botId.value, name: "Chef" }), tab: shownTab, onFailure: (error) => failures.push(error) }));
  return { memory, botId, tab: shownTab, failures, stop: () => scope.stop() };
}

describe("a bot card's Rooms memory as the card moves to another bot", () => {
  it("drops the answer for the bot the card left", async () => {
    const card = cardOf();
    card.botId.value = "8";
    await nextTick();
    reads[0].resolve(MEMORY("7"));
    await nextTurn();
    expect([reads.map((read) => read.botId), card.memory.roomsMemory.value, card.memory.loaded.value]).toEqual([["7", "8"], null, false]);
    reads[1].resolve(MEMORY("8"));
    await nextTurn();
    expect([card.memory.roomsMemory.value.text, card.memory.loaded.value]).toEqual(["## Garden\n- bot 8", true]);
    card.stop();
  });

  it("marks the card failed, and says so once, when the read for its bot fails", async () => {
    const card = cardOf();
    const refusal = Object.assign(new Error("down"), { status: 503 });
    reads[0].reject(refusal);
    await nextTurn();
    expect([card.memory.loadFailed.value, card.failures]).toEqual([true, [refusal]]);
    card.stop();
  });

  it("marks nothing failed when the read that fails is for the bot the card left", async () => {
    const card = cardOf();
    card.botId.value = "8";
    await nextTick();
    reads[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await nextTurn();
    expect(card.memory.loadFailed.value).toBe(false);
    card.stop();
  });

  it("clears the memory and count shown as it moves to another bot", async () => {
    const card = cardOf();
    reads[0].resolve(MEMORY("7"));
    await nextTurn();
    const before = [card.memory.hasRoomsMemory.value, card.memory.commonCount.value, card.memory.loaded.value];
    card.tab.value = "instructions";
    card.botId.value = "8";
    await nextTick();
    expect([before, [card.memory.roomsMemory.value, card.memory.commonCount.value, card.memory.loaded.value]]).toEqual([[true, "50+", true], [null, "0", false]]);
    card.stop();
  });
});
