import { effectScope, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";

// A bot's additions being edited on its card (useBotInstructions): Escape in the box closes it at once when nothing was
// changed, and asks first when something was typed, so a stray Escape never throws away what the person wrote; Keep
// editing goes back to the box with the text as it was, Discard closes it. The instructions route is a stand-in.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { instructions: vi.fn(async () => ({ additions: "Reply in British English.", canChange: true })) } }));
const { useBotInstructions } = await import("../../src/components/mercbot/useBotInstructions.js");

async function editing() {
  const scope = effectScope();
  const card = scope.run(() => useBotInstructions({ bot: () => ({ id: "7", name: "Chef" }), tab: ref("details"), activity: () => null, onSaved: () => {}, onFailure: () => {} }));
  await nextTurn();
  expect(card.instructions.value).not.toBeNull();
  await card.editAdditions();
  return card;
}

describe("Escape in a bot's additions", () => {
  it("closes the box at once when nothing was changed", async () => {
    const card = await editing();
    card.escapeAdditions();
    expect([card.editingAdditions.value, card.askingDiscard.value]).toEqual([false, false]);
  });

  it("asks before discarding what was typed, and Keep editing keeps it", async () => {
    const card = await editing();
    card.additionsDraft.value = "Reply in British English.\nNever book before 9.";
    card.escapeAdditions();
    expect([card.editingAdditions.value, card.askingDiscard.value]).toEqual([true, true]);
    await card.keepEditing();
    expect([card.editingAdditions.value, card.askingDiscard.value, card.additionsDraft.value]).toEqual([true, false, "Reply in British English.\nNever book before 9."]);
  });

  it("closes the box when the person chooses Discard", async () => {
    const card = await editing();
    card.additionsDraft.value = "Something else";
    card.escapeAdditions();
    card.cancelAdditions();
    expect([card.editingAdditions.value, card.askingDiscard.value]).toEqual([false, false]);
  });
});
