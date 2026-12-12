import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Settings → General's Blocked people (D-227): Unblock beside a person unblocks them, takes their row away and tells the
// person so; a refused unblock is told to the shell and keeps the row. The home's answers are stand-ins.
const home = vi.hoisted(() => ({ unblocked: [], refuse: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { blocked: async () => ({ blocked: ["2"], people: [{ id: "2", name: "Ben" }], others: true }) }
}));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({
  useBlocks: () => ({
    unblock: async (id) => {
      home.unblocked.push(id);
      if (home.refuse) throw home.refuse;
    }
  })
}));
const { default: MercbotBlockedPeople } = await import("../../src/components/mercbot/MercbotBlockedPeople.vue");

/** The section once read and Ben's Unblock pressed, with what it told the shell. */
async function unblockBen() {
  const told = { notify: [], failure: [] };
  const first = await renderedWithPresses(MercbotBlockedPeople, {
    onNotify: (words) => told.notify.push(words),
    onFailure: (error) => told.failure.push(error)
  }, { drive: (setup) => setup.load() });
  await pressOf(first.drawn, "VBtn", "Unblock Ben")();
  // The section drawn again with the rows the press left.
  const after = await renderedWithPresses(MercbotBlockedPeople, {}, {
    drive: async (setup) => {
      await setup.load();
      setup.people = first.setup.people;
    }
  });
  return { told, text: after.text };
}

describe("Unblock in Settings' Blocked people", () => {
  it("unblocks the person, takes their row away and says they're unblocked", async () => {
    home.unblocked = [];
    home.refuse = null;
    const { told, text } = await unblockBen();
    expect(home.unblocked).toEqual(["2"]);
    expect(told).toEqual({ notify: ["Ben is unblocked"], failure: [] });
    expect(text).toBe(
      "Blocked people You haven't blocked anyone. Block someone from their card: their messages are hidden from you and they can't message you directly."
    );
  });

  it("tells the shell an unblock that was refused, and keeps the person listed", async () => {
    home.unblocked = [];
    home.refuse = Object.assign(new Error("Only people in this home can do that."), { status: 403 });
    const { told, text } = await unblockBen();
    expect(home.unblocked).toEqual(["2"]);
    expect(told).toEqual({ notify: [], failure: [home.refuse] });
    expect(text).toBe("Blocked people Ben Unblock");
  });
});
