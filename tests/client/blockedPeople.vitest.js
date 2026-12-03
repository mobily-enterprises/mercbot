import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → General's Blocked people (D-227): only in a home with other people in it, or with someone blocked, since a
// home of one person (any copy of Mercbot on its own) has no one to block; there it lists the people blocked, each with
// Unblock, or says how to block someone. The home's answer is a stand-in.
const blocked = vi.fn();
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { blocked: () => blocked() } }));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ unblock: async () => {} }) }));
const { default: MercbotBlockedPeople } = await import("../../src/components/mercbot/MercbotBlockedPeople.vue");

const read = async (answer) => {
  blocked.mockResolvedValueOnce(answer);
  return (await rendered(MercbotBlockedPeople, {}, (setup) => setup.load())).text;
};

describe("Settings' Blocked people", () => {
  it("isn't there in a home of one person", async () => {
    expect(await read({ blocked: [], people: [], others: false })).toBe("");
  });

  it("says how to block someone in a home with others, and lists whom the person blocked", async () => {
    expect(await read({ blocked: [], people: [], others: true })).toContain("You haven't blocked anyone.");
    const listed = await read({ blocked: ["2"], people: [{ id: "2", name: "Ben" }], others: true });
    expect(listed).toContain("Blocked people Ben Unblock");
  });
});
