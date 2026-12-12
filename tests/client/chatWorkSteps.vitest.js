import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// With several bots working in one chat, the status line shows each bot's own step: the page keeps the step each
// working bot is on, by chat and bot, from its working events and from a chat read, and forgets it once the bot stops.

vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => ({ ...(await importOriginal()), chatsApi: {} }));

function workIn() {
  const store = { updateChat: vi.fn(), messagesByChat: ref({ 4: [] }) };
  const work = useChatWork({ store });
  return { work, steps: () => work.stepsByChat.value["4"] || {} };
}

describe("each working bot's own step", () => {
  it("keeps the step a working bot names", () => {
    const { work, steps } = workIn();
    work.botWorking("4", "7", true, null, "Reading the menu");
    work.botWorking("4", "8", true, null, "Checking prices");
    expect(steps()).toEqual({ 7: "Reading the menu", 8: "Checking prices" });
  });

  it("keeps the bot's step when a working event names none", () => {
    const { work, steps } = workIn();
    work.botWorking("4", "7", true, null, "Reading the menu");
    work.botWorking("4", "7", true);
    expect(steps()).toEqual({ 7: "Reading the menu" });
  });

  it("forgets the bot's step once it stops", () => {
    const { work, steps } = workIn();
    work.botWorking("4", "7", true, null, "Reading the menu");
    work.botWorking("4", "8", true, null, "Checking prices");
    work.botWorking("4", "7", false);
    expect(steps()).toEqual({ 8: "Checking prices" });
  });

  it("takes each working bot's step from a chat read", () => {
    const { work, steps } = workIn();
    work.chatFromServer([
      {
        id: "4",
        bots: [
          { botId: "7", working: { status: "Reading the menu", at: "2026-12-10T10:00:00.000Z" } },
          { botId: "8", working: { status: null, at: null } },
          { botId: "9", working: null }
        ]
      }
    ]);
    expect(steps()).toEqual({ 7: "Reading the menu", 8: "" });
  });
});
