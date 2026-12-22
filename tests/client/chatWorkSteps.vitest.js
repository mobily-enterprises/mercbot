import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// With several bots working in one chat, the status line shows each bot's own step: the page keeps the step each
// working bot is on, by chat and bot, from its working events and from a chat read, and forgets it once the bot stops.

vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => ({ ...(await importOriginal()), chatsApi: {} }));

function workIn() {
  const store = { updateChat: vi.fn(), knowsChat: () => true, messagesByChat: ref({ 4: [] }) };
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

describe("the status line in the chat list", () => {
  /** The shell's messages as far as the work touches them: the chats the page has, and the rows it was given. */
  function workWith(known) {
    const rows = [];
    const store = { updateChat: (row) => rows.push(row), knowsChat: (chatId) => known.includes(String(chatId)), messagesByChat: ref({}) };
    return { work: useChatWork({ store }), rows };
  }

  it("shows a working bot's step as the preview of a chat the page has", () => {
    const { work, rows } = workWith(["4"]);
    work.setWork("4", "Reading the menu");
    expect(rows).toEqual([{ id: "4", preview: "Reading the menu" }]);
  });

  it("adds no row for a chat the page hasn't read yet (one a bot's task just made), which its news brings whole", () => {
    // A row of the step alone would stand in the list untitled and without its bot ("New room"), and a call from it, as
    // the work ends, would say so (amazing mode, J4: an app's button asking a bot works in a chat made for the task).
    const { work, rows } = workWith(["4"]);
    work.setWork("9", "Reading the menu");
    expect([rows, work.workByChat.value["9"]]).toEqual([[], "Reading the menu"]);
  });
});
